// Right-side detail panel — pulls content from BLOCKS by id.

const { BLOCKS, ISA, ROLES } = window;

function Panel({ selectedId, fsmState, kernelIdx, cycle, mode }) {
  const b = BLOCKS[selectedId] || BLOCKS.overview;

  // Specialised insets for certain blocks
  const inset = (() => {
    if (b.id === 'gpu') return <FsmInset fsmState={fsmState}/>;
    if (b.id === 'tensor') return <TensorInset/>;
    if (b.id === 'overview') return <RolesInset/>;
    if (b.id === 'fifo') return <FifoModeInset/>;
    if (b.id === 'arm') return <ArmInset cycle={cycle}/>;
    return null;
  })();

  return (
    <aside>
      <div className="pane">
        <div className="pane-label">selected · click any block</div>
        <h2>{b.name}</h2>
        <div className="pane-source mono">{b.file}</div>
        <p>{b.blurb}</p>
        {b.chips && (
          <div style={{ marginTop: 12 }}>
            {b.chips.map(c => <span key={c} className="chip on">{c}</span>)}
          </div>
        )}
      </div>
      {b.rows && (
        <div className="pane">
          <div className="pane-label">signals · parameters</div>
          {b.rows.map(([k, v], i) => (
            <div key={i} className="row">
              <div className="k">{k}</div>
              <div className="v">{v}</div>
            </div>
          ))}
        </div>
      )}
      {inset && <div className="pane">{inset}</div>}
    </aside>
  );
}

function FsmInset({ fsmState }) {
  const states = ['IDLE','FETCH','FETCH_WAIT','DECODE','EXEC','MEM','MEM2','WB','DONE'];
  return (
    <>
      <div className="pane-label">fsm · current state</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 6 }}>
        {states.map(s => (
          <div key={s} style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '4px 8px',
            border: '1px solid var(--line)',
            background: s === fsmState ? 'rgba(240,192,96,0.08)' : 'transparent',
            borderColor: s === fsmState ? 'var(--amber)' : 'var(--line)',
          }}>
            <div style={{
              width: 6, height: 6, borderRadius: '50%',
              background: s === fsmState ? 'var(--amber)' : 'var(--fg-mute)',
              boxShadow: s === fsmState ? '0 0 6px var(--amber)' : 'none',
            }}/>
            <span className="mono" style={{ fontSize: 11, color: s === fsmState ? 'var(--fg)' : 'var(--fg-dim)' }}>{s}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function TensorInset() {
  const stages = ['mul', 'align/add', 'norm/round'];
  return (
    <>
      <div className="pane-label">3-stage pipeline · per lane</div>
      <div style={{ marginTop: 8 }}>
        {stages.map((s, i) => (
          <div key={s} className="row">
            <div className="k mono">stage {i + 1}</div>
            <div className="v mono amber">{s}</div>
          </div>
        ))}
      </div>
      <div className="pane-label" style={{ marginTop: 18 }}>shift register</div>
      <div className="row"><div className="k mono">shift_done[0]</div><div className="v mono">stage 1 valid</div></div>
      <div className="row"><div className="k mono">shift_done[1]</div><div className="v mono">latch result</div></div>
      <div className="row"><div className="k mono">shift_done[2]</div><div className="v mono green">done</div></div>
    </>
  );
}

function RolesInset() {
  return (
    <>
      <div className="pane-label">component roles \u00b7 at a glance</div>
      <div style={{ marginTop: 8 }}>
        {ROLES.map(r => (
          <div key={r.id} style={{
            padding: '8px 0', borderTop: '1px dashed var(--line)',
          }}>
            <div style={{
              display: 'flex', justifyContent: 'space-between',
              fontFamily: 'JetBrains Mono', fontSize: 10, marginBottom: 3,
            }}>
              <span style={{ color: 'var(--green)', textTransform: 'uppercase', letterSpacing: '.1em' }}>
                {(BLOCKS[r.id] || {}).name || r.id}
              </span>
              <span style={{ color: 'var(--amber)', textTransform: 'uppercase', letterSpacing: '.1em' }}>
                {r.role}
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--fg-dim)', lineHeight: 1.5 }}>{r.one}</div>
          </div>
        ))}
      </div>
      <div className="pane-label" style={{ marginTop: 18 }}>two parallel planes</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
        <div style={{ padding: '8px 10px', border: '1px solid var(--green-dim)', background: 'rgba(109,240,163,0.04)' }}>
          <div className="mono" style={{ fontSize: 10, color: 'var(--green)', letterSpacing: '.12em' }}>DATA PLANE</div>
          <div style={{ fontSize: 11, color: 'var(--fg)', marginTop: 4, fontFamily: 'JetBrains Mono' }}>
            NET\u2192FIFO\u2192GPU\u2192NET
          </div>
        </div>
        <div style={{ padding: '8px 10px', border: '1px solid var(--line-bright)', background: 'rgba(106,166,255,0.04)' }}>
          <div className="mono" style={{ fontSize: 10, color: 'var(--blue)', letterSpacing: '.12em' }}>CONTROL PLANE</div>
          <div style={{ fontSize: 11, color: 'var(--fg)', marginTop: 4, fontFamily: 'JetBrains Mono' }}>
            Host PCI + ARM (parallel, bypassed from packets)
          </div>
        </div>
      </div>
    </>
  );
}

function IsaInset() {
  return (
    <>
      <div className="pane-label">custom gpu isa · isa_defines.vh</div>
      <div style={{ marginTop: 8 }}>
        {ISA.map(([name, op, desc]) => (
          <div key={name} style={{
            display: 'grid', gridTemplateColumns: '76px 60px 1fr', gap: 6,
            padding: '4px 0', borderTop: '1px dashed var(--line)',
            fontFamily: 'JetBrains Mono', fontSize: 10,
          }}>
            <span style={{ color: 'var(--green)' }}>{name}</span>
            <span style={{ color: 'var(--fg-mute)' }}>{op}</span>
            <span style={{ color: 'var(--fg-dim)' }}>{desc}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function FifoModeInset() {
  const modes = [
    ['00', 'BYPASS',   'in → out hairpin', 'var(--fg-dim)'],
    ['01', 'HOST RW',  'sw write/read brams', 'var(--blue)'],
    ['11', 'NETWORK',  'enqueue ingress packets', 'var(--green)'],
  ];
  return (
    <>
      <div className="pane-label">fifo_mode · sw_cmd[1:0]</div>
      <div style={{ marginTop: 8 }}>
        {modes.map(([code, name, desc, color]) => (
          <div key={code} style={{
            display: 'grid', gridTemplateColumns: '36px 90px 1fr', gap: 8,
            padding: '6px 0', borderTop: '1px dashed var(--line)',
            fontFamily: 'JetBrains Mono', fontSize: 11,
          }}>
            <span style={{ color: 'var(--amber)' }}>{code}</span>
            <span style={{ color }}>{name}</span>
            <span style={{ color: 'var(--fg-dim)' }}>{desc}</span>
          </div>
        ))}
      </div>
    </>
  );
}

function ArmInset({ cycle }) {
  const minCycles = 600;
  const pct = Math.min(100, (cycle % (minCycles * 1.4)) / minCycles * 100);
  return (
    <>
      <div className="pane-label">cpu_done guard</div>
      <p className="dim mono" style={{ fontSize: 11, lineHeight: 1.5 }}>
        Pipeline races ahead of committed execution. Done = (cycle ≥ 600) AND (pc_t0 ≥ 8).
      </p>
      <div style={{
        height: 6, background: 'var(--bg-2)', border: '1px solid var(--line)',
        marginTop: 10, overflow: 'hidden',
      }}>
        <div style={{
          width: `${pct}%`, height: '100%',
          background: pct >= 100 ? 'var(--green)' : 'var(--amber)',
          transition: 'width .2s linear',
        }}/>
      </div>
      <div style={{
        display: 'flex', justifyContent: 'space-between', marginTop: 6,
        fontFamily: 'JetBrains Mono', fontSize: 10, color: 'var(--fg-mute)'
      }}>
        <span>0</span>
        <span>{Math.floor(cycle % (minCycles * 1.4))} / {minCycles} cyc</span>
        <span>{minCycles}</span>
      </div>
    </>
  );
}

window.Panel = Panel;
