// Main app — wires the diagram, panel, trace and animation clock together.

const { useState, useEffect, useRef, useMemo } = React;
const { Diagram, Panel, Trace, BLOCKS, KERNEL, FSM } = window;

// One inference iteration in beats. Each beat = one row in the timeline below.
// Beat duration is BEAT_SEC seconds at 1× speed.
const BEAT_SEC = 0.55;

// Scripted timeline for "Inference" mode. One entry = one beat.
// Each entry says which kernel instr is active, what FSM state, what data flows,
// which blocks are "hot" (the focus of attention), and helpers for the tensor unit.
const TIMELINE_INFER = [
  // Phase 1 — packet capture into Feature BRAM (FIFO_IN mode)
  { k: -1, fsm: 'IDLE',    flows: ['ingress'],          hot: ['net_in', 'fifo'],     note: '① packet arrives · ctrl≠0 = SOP'  },
  { k: -1, fsm: 'IDLE',    flows: ['ingress'],          hot: ['fifo'],               note: '② word-by-word capture into Feature BRAM' },
  { k: -1, fsm: 'IDLE',    flows: ['ingress'],          hot: ['fifo'],               note: '③ ctrl≠0 = EOP · pkt_ready ↑' },
  // Phase 2 — host orchestration (control plane kicks off compute)
  { k: -1, fsm: 'IDLE',    flows: ['host'],             hot: ['host', 'weight'],     note: '④ host pre-loads Weight BRAM via PCI' },
  { k: -1, fsm: 'IDLE',    flows: ['host'],             hot: ['host', 'gpu'],        note: '⑤ host writes sw_cmd[4] → gpu_start' },
  // Phase 3 — GPU MLP forward pass (data plane compute)
  { k: 0,  fsm: 'FETCH',   flows: ['fetch'],            hot: ['gpu'],                note: '⑥ GPU running · fetch instr 0'  },
  { k: 0,  fsm: 'DECODE',  flows: ['decode'],           hot: ['regfile'],            note: 'decode LDW64'   },
  { k: 0,  fsm: 'EXEC',    flows: ['exec_mem'],         hot: ['regfile'],            note: 'addr calc'      },
  { k: 0,  fsm: 'MEM',     flows: ['weight_rd'],        hot: ['weight'],             note: 'read weights from Weight BRAM'    },
  { k: 0,  fsm: 'WB',      flows: ['decode'],           hot: ['regfile'],            note: 'wb R1'          },
  { k: 1,  fsm: 'FETCH',   flows: ['fetch'],            hot: ['gpu'],                note: 'fetch LD64'     },
  { k: 1,  fsm: 'MEM',     flows: ['feat_io'],          hot: ['fifo'],               note: 'read features from Feature BRAM' },
  { k: 1,  fsm: 'WB',      flows: ['decode'],           hot: ['regfile'],            note: 'wb R2'          },
  { k: 2,  fsm: 'FETCH',   flows: ['fetch'],            hot: ['gpu'],                note: 'fetch LDB64'    },
  { k: 2,  fsm: 'MEM',     flows: ['bias_rd'],          hot: ['bias'],               note: 'read bias from Bias ROM' },
  { k: 2,  fsm: 'WB',      flows: ['decode'],           hot: ['regfile'],            note: 'wb R3'          },
  { k: 3,  fsm: 'FETCH',   flows: ['fetch'],            hot: ['gpu'],                note: 'fetch BF_MAC'   },
  { k: 3,  fsm: 'EXEC',    flows: ['exec_mac'],         hot: ['tensor'], mac: 1,    note: '4× BF16 MAC · stage 1' },
  { k: 3,  fsm: 'MEM',     flows: ['exec_mac'],         hot: ['tensor'], mac: 2,    note: 'mac stage 2'    },
  { k: 3,  fsm: 'MEM',     flows: ['exec_mac'],         hot: ['tensor'], mac: 3,    note: 'mac stage 3 · done' },
  { k: 3,  fsm: 'WB',      flows: ['decode'],           hot: ['regfile'],            note: 'wb R4 (acc)' },
  { k: 4,  fsm: 'EXEC',    flows: ['exec_alu'],         hot: ['gpu'],                note: 'RELU activation' },
  { k: 4,  fsm: 'WB',      flows: ['decode'],           hot: ['regfile'],            note: 'wb R5'          },
  { k: 5,  fsm: 'EXEC',    flows: ['exec_mem'],         hot: ['regfile'],            note: 'st addr'        },
  { k: 5,  fsm: 'MEM',     flows: ['feat_io'],          hot: ['fifo'],               note: 'ST64 → Feature BRAM' },
  // Phase 4 — drain result as packet (FIFO_OUT mode)
  { k: 6,  fsm: 'DONE',    flows: [],                   hot: ['gpu'],                note: '⑦ gpu_done ↑' },
  { k: -1, fsm: 'IDLE',    flows: ['egress'],           hot: ['fifo', 'net_out'],    note: '⑧ host: fifo_mode → FIFO_OUT'  },
  { k: -1, fsm: 'IDLE',    flows: ['egress'],           hot: ['net_out'],            note: '⑨ result packet leaves'     },
];

const TIMELINE_ARM = [
  { k: -1, fsm: 'IDLE', flows: ['host'],     hot: ['host'],   note: 'host loads imem'  },
  { k: -1, fsm: 'IDLE', flows: ['arm_run'],  hot: ['arm'],    note: 't0 fetch'         },
  { k: -1, fsm: 'IDLE', flows: ['arm_run'],  hot: ['arm'],    note: 't1 fetch'         },
  { k: -1, fsm: 'IDLE', flows: ['arm_run'],  hot: ['arm'],    note: 't2 fetch'         },
  { k: -1, fsm: 'IDLE', flows: ['arm_run'],  hot: ['arm'],    note: 't3 fetch'         },
  { k: -1, fsm: 'IDLE', flows: ['arm_run'],  hot: ['arm'],    note: 'add-1 loop'       },
  { k: -1, fsm: 'IDLE', flows: ['arm_run'],  hot: ['arm'],    note: 'iter 14/14'       },
  { k: -1, fsm: 'IDLE', flows: [],           hot: ['arm'],    note: 'cpu_done ↑'       },
];

const TIMELINE_IDLE = [
  { k: -1, fsm: 'IDLE', flows: [],     hot: [],     note: 'idle' },
];

const TIMELINES = {
  inference: TIMELINE_INFER,
  arm: TIMELINE_ARM,
  idle: TIMELINE_IDLE,
};

function App() {
  const [tick, setTick] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [mode, setMode] = useState('inference');
  const [selected, setSelected] = useState('overview');
  const [stepBeat, setStepBeat] = useState(null); // null = follow tick; number = manual

  const tickRef = useRef(0);
  useEffect(() => {
    let raf;
    let last = performance.now();
    const loop = (now) => {
      const dt = (now - last) / 1000;
      last = now;
      if (playing && stepBeat === null) {
        tickRef.current += dt * speed;
        setTick(tickRef.current);
      } else {
        last = now;
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, stepBeat]);

  const timeline = TIMELINES[mode];
  const autoBeatIdx = Math.floor(tick / BEAT_SEC) % timeline.length;
  const beatIdx = stepBeat !== null ? ((stepBeat % timeline.length) + timeline.length) % timeline.length : autoBeatIdx;
  const beatT = stepBeat !== null ? 0.5 : (tick / BEAT_SEC) % 1;
  const beat = timeline[beatIdx];

  const stepBy = (delta) => {
    setPlaying(false);
    setStepBeat(prev => {
      const cur = prev !== null ? prev : autoBeatIdx;
      return cur + delta;
    });
  };
  const resumePlay = () => {
    if (stepBeat !== null) {
      tickRef.current = beatIdx * BEAT_SEC;
      setTick(tickRef.current);
      setStepBeat(null);
    }
    setPlaying(p => !p);
  };

  // Reset whenever mode changes
  useEffect(() => { setStepBeat(null); }, [mode]);

  // Activity table — derived from current beat's flows[]
  const activity = useMemo(() => {
    const t = {};
    for (const f of beat.flows) t[f] = true;
    if (mode !== 'idle') t['gpu_run'] = mode === 'inference';
    return t;
  }, [beat, mode]);

  // Cycle counter — synth cycles, not seconds
  const cycle = Math.floor(tick * 50);

  // Tensor lane lighting — based on beat.mac (1..3), staggered per lane
  const macLit = useMemo(() => {
    if (!beat.mac) return [0, 0, 0, 0];
    const base = beat.mac;
    return [base, base, base, base];
  }, [beat]);
  const macValues = useMemo(() => {
    if (!beat.mac && !activity['exec_mac']) return null;
    // Pseudo BF16-looking values — visual flavor
    const bag = ['0.42', '-0.18', '1.07', '0.55', '0.91', '-0.33', '0.06', '0.78'];
    const base = (beatIdx * 4) % bag.length;
    return [bag[base], bag[(base+1) % bag.length], bag[(base+2) % bag.length], bag[(base+3) % bag.length]];
  }, [beat, activity, beatIdx]);

  // Packet fill in FIFO — fill on ingress beats, drain on egress
  const packetX = useMemo(() => {
    if (mode !== 'inference') return 12;
    if (beat.flows.includes('ingress')) return Math.floor(beatT * 24);
    if (beat.flows.includes('egress')) return Math.max(0, 24 - Math.floor(beatT * 24));
    return 22;
  }, [beat, beatT, mode]);

  // Data has landed in Feature BRAM — true after ingress capture, until egress drains
  const dataLoaded = mode === 'inference'
    && !beat.flows.includes('ingress')
    && (packetX > 18 || beat.flows.includes('feat_io') || beat.flows.includes('exec_mac') || beat.flows.includes('weight_rd') || beat.flows.includes('bias_rd') || beat.flows.includes('egress'));

  const dotPhase = (tick * 0.6) % 1; // for stroke-dashoffset animation
  const threadT = tick * 1.5;

  const hotIds = beat.hot;
  const fsmState = beat.fsm;
  const kernelIdx = beat.k >= 0 ? beat.k : -1;

  return (
    <div className="app">
      <header>
        <div className="crest">
          <div className="crest-mark"/>
          <div>
            <div className="title">FPGA SoC · Architecture Map</div>
            <div className="subtitle mono">arm_cpu_wrapper + gpu_core_min · bf16 tensor · netfpga datapath</div>
          </div>
        </div>
        <div className="spacer"/>

        <div className="ctrl-group" role="tablist">
          {[
            ['idle',      'Idle'],
            ['inference', 'Inference'],
            ['arm',       'ARM'],
          ].map(([k, label]) => (
            <button key={k}
                    className={`ctrl ${mode === k ? 'active' : ''}`}
                    onClick={() => { setMode(k); }}>
              {label}
            </button>
          ))}
        </div>

        <div className="ctrl-group">
          <button className="ctrl" onClick={() => stepBy(-1)} title="previous step">◀ prev</button>
          <button className={`ctrl ${playing && stepBeat === null ? 'active' : ''}`} onClick={resumePlay}>
            {playing && stepBeat === null ? '❙❙ pause' : '▶ play'}
          </button>
          <button className="ctrl" onClick={() => stepBy(+1)} title="next step">next ▶</button>
          <button className="ctrl" onClick={() => { tickRef.current = 0; setTick(0); setStepBeat(0); setPlaying(false); }}>
            ↻ reset
          </button>
          {[0.5, 1, 2, 4].map(s => (
            <button key={s} className={`ctrl ${speed === s ? 'active' : ''}`}
                    onClick={() => setSpeed(s)}>{s}×</button>
          ))}
        </div>

        <div className="clock mono">
          CLK <span style={{ color: 'var(--fg)' }}>{String(cycle).padStart(6, '0')}</span>
        </div>
        <div className={`led ${playing && stepBeat === null ? '' : 'off'}`}/>
      </header>

      <main>
        <div className="scope">
          scope · <strong>{mode.toUpperCase()}</strong> · beat {beatIdx + 1}/{timeline.length} · <span style={{color:'var(--green)'}}>{beat.note}</span>
        </div>
        <div className="corner-label">© NetFPGA-class · 64-bit datapath</div>
        <span className="corner tl"/>
        <span className="corner tr"/>
        <span className="corner bl"/>
        <span className="corner br"/>

        <div className="diagram-wrap">
          <Diagram
            activity={activity}
            dotPhase={dotPhase}
            fsmState={fsmState}
            threadT={threadT}
            macLit={macLit}
            macValues={macValues}
            packetX={packetX}
            dataLoaded={dataLoaded}
            selected={selected}
            onSelect={setSelected}
            hotIds={hotIds}
          />
        </div>
      </main>

      <Panel selectedId={selected} fsmState={fsmState} kernelIdx={kernelIdx} cycle={cycle} mode={mode}/>

      <Trace kernelIdx={kernelIdx} fsmState={fsmState} mode={mode} cycle={cycle}/>
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(<App/>);
