// SVG block diagram. Coordinates target a 1200×680 viewBox; everything
// scales responsively to the main pane.

const { useMemo } = React;

// Layout constants — tweak here, everything else flows from these.
const L = {
  // Top row — network plumbing
  netIn:   { x: 30,   y: 36,  w: 96,  h: 56 },
  fifo:    { x: 156,  y: 26,  w: 760, h: 76 },
  netOut:  { x: 940,  y: 36,  w: 96,  h: 56 },

  // Host bar (left rail)
  host:    { x: 30,   y: 130, w: 96,  h: 460 },

  // Middle band — ARM
  arm:     { x: 156,  y: 130, w: 384, h: 110 },

  // GPU core super-block
  gpu:     { x: 156,  y: 264, w: 760, h: 326 },
  // GPU sub-blocks (relative to gpu but expressed absolute for simplicity)
  gpuFsm:    { x: 178,  y: 308, w: 134, h: 88 },
  gpuImem:   { x: 178,  y: 412, w: 134, h: 56 },
  gpuRf:     { x: 332,  y: 308, w: 158, h: 160 },
  gpuAlu:    { x: 510,  y: 308, w: 134, h: 70 },
  gpuLdst:   { x: 510,  y: 396, w: 134, h: 72 },
  gpuTensor: { x: 666,  y: 308, w: 232, h: 160 },

  // Memories — right column
  weight:  { x: 940,  y: 130, w: 230, h: 130 },
  bias:    { x: 940,  y: 280, w: 230, h: 100 },
};

const cx = (b) => b.x + b.w / 2;
const cy = (b) => b.y + b.h / 2;
const right = (b) => b.x + b.w;
const bottom = (b) => b.y + b.h;

// Wires — define routes once. Each wire has a path, a "phase" key into
// the activity table, and an optional bus flag.
const WIRES = [
  // Network plane
  { id: 'in→fifo',   d: `M ${right(L.netIn)} ${cy(L.netIn)} L ${L.fifo.x} ${cy(L.netIn)}`, phase: 'ingress', bus: true },
  { id: 'fifo→out',  d: `M ${right(L.fifo)} ${cy(L.netOut)} L ${L.netOut.x} ${cy(L.netOut)}`, phase: 'egress',  bus: true },

  // Host → blocks (left rail to ARM, GPU, FIFO control)
  { id: 'host→fifo', d: `M ${cx(L.host)} ${L.host.y} L ${cx(L.host)} 64 L ${L.fifo.x} 64`, phase: 'host' },
  { id: 'host→arm',  d: `M ${right(L.host)} ${cy(L.arm)} L ${L.arm.x} ${cy(L.arm)}`, phase: 'host' },
  { id: 'host→gpu',  d: `M ${right(L.host)} ${L.gpu.y + 22} L ${L.gpu.x} ${L.gpu.y + 22}`, phase: 'host' },

  // (no ARM ↔ FIFO wire — ARM is bypassed from the packet path on purpose)

  // GPU ↔ Feature BRAM (FIFO)  — bram_addr/wdata/we/rdata
  { id: 'gpu→feat',  d: `M ${L.gpu.x + 200} ${L.gpu.y} L ${L.gpu.x + 200} ${bottom(L.fifo)}`, phase: 'feat_io', bus: true },

  // GPU → Weight BRAM
  { id: 'gpu→weight', d: `M ${right(L.gpu)} ${L.weight.y + 38} L ${L.weight.x} ${L.weight.y + 38}`, phase: 'weight_rd', bus: true },
  // GPU → Bias ROM
  { id: 'gpu→bias',   d: `M ${right(L.gpu)} ${L.bias.y + 30}   L ${L.bias.x}   ${L.bias.y + 30}`,   phase: 'bias_rd',   bus: true },

  // Internal GPU wires
  { id: 'imem→fsm',  d: `M ${cx(L.gpuImem)} ${L.gpuImem.y} L ${cx(L.gpuImem)} ${bottom(L.gpuFsm)}`, phase: 'fetch' },
  { id: 'fsm→rf',    d: `M ${right(L.gpuFsm)} ${cy(L.gpuFsm)} L ${L.gpuRf.x} ${cy(L.gpuFsm)}`, phase: 'decode' },
  { id: 'rf→alu',    d: `M ${right(L.gpuRf)} ${L.gpuAlu.y + 22} L ${L.gpuAlu.x} ${L.gpuAlu.y + 22}`, phase: 'exec_alu' },
  { id: 'rf→ldst',   d: `M ${right(L.gpuRf)} ${L.gpuLdst.y + 22} L ${L.gpuLdst.x} ${L.gpuLdst.y + 22}`, phase: 'exec_mem' },
  { id: 'rf→tensor', d: `M ${right(L.gpuRf)} ${cy(L.gpuTensor)} L ${L.gpuTensor.x} ${cy(L.gpuTensor)}`, phase: 'exec_mac' },
];

// A flat clickable-region list — used for hit testing in JSX.
const HITS = [
  { id: 'net_in',  rect: L.netIn },
  { id: 'fifo',    rect: L.fifo },
  { id: 'net_out', rect: L.netOut },
  { id: 'host',    rect: L.host },
  { id: 'arm',     rect: L.arm },
  { id: 'gpu',     rect: L.gpu, edgeOnly: true },
  { id: 'regfile', rect: L.gpuRf, parent: 'gpu' },
  { id: 'tensor',  rect: L.gpuTensor, parent: 'gpu' },
  { id: 'weight',  rect: L.weight },
  { id: 'bias',    rect: L.bias },
];

// Compute path length for dash animation
function pathLength(d) {
  // crude — sum segment lengths from M/L commands
  const tokens = d.split(/[ML]/).filter(Boolean).map(s => s.trim().split(/\s+/).map(Number));
  let total = 0; let last = null;
  for (const [x, y] of tokens) {
    if (last) total += Math.hypot(x - last[0], y - last[1]);
    last = [x, y];
  }
  return total || 1;
}

function Block({ id, rect, label, sub, kicker, active, hot, selected, onSelect, children }) {
  const cls = ['blk-rect', active && 'active', hot && 'hot', selected && 'selected'].filter(Boolean).join(' ');
  return (
    <g onClick={() => onSelect(id)}>
      <rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} className={cls} rx={1} />
      {kicker && (
        <text x={rect.x + 10} y={rect.y + 16} className="blk-sub">{kicker}</text>
      )}
      <text x={rect.x + 10} y={rect.y + (kicker ? 32 : 22)} className="blk-label">{label}</text>
      {sub && (
        <text x={rect.x + 10} y={rect.y + (kicker ? 46 : 36)} className="blk-sub">{sub}</text>
      )}
      {children}
    </g>
  );
}

function Wire({ wire, activity, dotPhase }) {
  const isActive = activity[wire.phase];
  const len = useMemo(() => pathLength(wire.d), [wire.d]);
  return (
    <g>
      <path d={wire.d} className={`wire ${wire.bus ? 'bus' : ''} ${isActive ? 'active' : ''}`} />
      {isActive && (
        <path
          d={wire.d}
          fill="none"
          stroke="var(--green)"
          strokeWidth={wire.bus ? 2.5 : 1.8}
          strokeDasharray={`6 ${len}`}
          strokeDashoffset={-((dotPhase * len) % len)}
          opacity={0.9}
          style={{ filter: 'drop-shadow(0 0 4px rgba(109,240,163,0.8))' }}
        />
      )}
    </g>
  );
}

function MacLanes({ rect, lit, values }) {
  // Four BF16 lanes — each shown as a vertical pipeline of 3 stages.
  const lanes = 4;
  const stages = 3;
  const padX = 14, padY = 24;
  const innerW = rect.w - padX * 2;
  const innerH = rect.h - padY - 32;
  const cellW = innerW / lanes - 4;
  const cellH = innerH / stages - 4;
  const out = [];
  for (let l = 0; l < lanes; l++) {
    for (let s = 0; s < stages; s++) {
      const x = rect.x + padX + l * (cellW + 4);
      const y = rect.y + padY + s * (cellH + 4);
      const isLit = lit && (lit[l] || 0) > s;
      out.push(
        <rect key={`${l}-${s}`} x={x} y={y} width={cellW} height={cellH}
              className={`mac-cell ${isLit ? 'lit' : ''}`} rx={0.5}/>
      );
      if (s === 0 && values && values[l] !== undefined) {
        out.push(
          <text key={`v-${l}`} x={x + cellW / 2} y={y + cellH / 2 + 3}
                textAnchor="middle"
                fontFamily="JetBrains Mono"
                fontSize="9"
                fill={isLit ? 'var(--amber)' : 'var(--fg-mute)'}>
            {values[l]}
          </text>
        );
      }
    }
  }
  // Stage labels
  const stageLabels = ['MUL', 'ADD', 'NORM'];
  stageLabels.forEach((sl, i) => {
    const y = rect.y + padY + i * (cellH + 4) + cellH / 2 + 3;
    out.push(
      <text key={`sl-${i}`} x={rect.x + 8} y={y}
            fontFamily="JetBrains Mono" fontSize="8"
            fill="var(--fg-mute)" letterSpacing="0.06em">{sl}</text>
    );
  });
  // Lane labels
  for (let l = 0; l < lanes; l++) {
    const x = rect.x + padX + l * (cellW + 4) + cellW / 2;
    out.push(
      <text key={`ll-${l}`} x={x} y={rect.y + rect.h - 14}
            textAnchor="middle"
            fontFamily="JetBrains Mono" fontSize="8"
            fill="var(--fg-mute)">L{l}</text>
    );
  }
  return <g>{out}</g>;
}

function FsmDots({ rect, current }) {
  const states = ['IDLE','FETCH','DECODE','EXEC','MEM','WB'];
  const idxMap = { IDLE: 0, FETCH: 1, FETCH_WAIT: 1, DECODE: 2, EXEC: 3, MEM: 4, MEM2: 4, WB: 5, DONE: 0 };
  const active = idxMap[current] ?? 0;
  return (
    <g>
      {states.map((s, i) => {
        const y = rect.y + 32 + i * 9;
        const isOn = i === active;
        return (
          <g key={s}>
            <circle cx={rect.x + 14} cy={y} r={2.5}
                    fill={isOn ? 'var(--amber)' : 'var(--fg-mute)'}
                    style={isOn ? { filter: 'drop-shadow(0 0 4px var(--amber))' } : {}}/>
            <text x={rect.x + 24} y={y + 3}
                  fontFamily="JetBrains Mono" fontSize="9"
                  fill={isOn ? 'var(--fg)' : 'var(--fg-mute)'}
                  letterSpacing="0.04em">{s}</text>
          </g>
        );
      })}
    </g>
  );
}

function ThreadDots({ rect, t }) {
  // Show 4-thread interleave bands moving through 5 pipe stages
  const labels = ['T0','T1','T2','T3'];
  const colors = ['var(--green)', 'var(--blue)', 'var(--amber)', 'var(--pink)'];
  const stages = 5;
  const padX = 12, padY = 50;
  const innerW = rect.w - padX * 2 - 56;
  const stageW = innerW / stages;
  const out = [];
  for (let s = 0; s < stages; s++) {
    out.push(
      <line key={`g-${s}`} x1={rect.x + padX + s * stageW} y1={rect.y + padY - 4}
            x2={rect.x + padX + s * stageW} y2={rect.y + rect.h - 8}
            stroke="var(--line)" strokeWidth="0.5" strokeDasharray="2 2"/>
    );
  }
  // Stage labels
  ['IF','ID','EX','M','WB'].forEach((s, i) => {
    out.push(
      <text key={`s-${i}`} x={rect.x + padX + i * stageW + stageW / 2} y={rect.y + padY - 6}
            textAnchor="middle"
            fontFamily="JetBrains Mono" fontSize="8" fill="var(--fg-mute)">{s}</text>
    );
  });
  // Threads
  for (let i = 0; i < 4; i++) {
    const stagePos = (Math.floor(t * 2) + i) % 5;
    const x = rect.x + padX + stagePos * stageW + stageW / 2;
    const y = rect.y + padY + 12 + i * 9;
    out.push(
      <text key={`tl-${i}`} x={rect.x + padX - 8} y={y + 3}
            textAnchor="end" fontFamily="JetBrains Mono" fontSize="8" fill={colors[i]}>{labels[i]}</text>
    );
    out.push(
      <rect key={`th-${i}`} x={x - 8} y={y - 3} width={16} height={6}
            fill={colors[i]} opacity={i === 0 ? 0.9 : 0.4} rx={0.5}/>
    );
  }
  return <g>{out}</g>;
}

function Diagram({ activity, dotPhase, fsmState, threadT, macLit, macValues, selected, onSelect, hotIds, packetX, dataLoaded }) {
  const isActive = (id) => activity[id];
  const isHot = (id) => hotIds.includes(id);
  const isSel = (id) => selected === id;

  return (
    <svg className="diagram" viewBox="0 0 1200 620" preserveAspectRatio="xMidYMid meet">
      {/* defs */}
      <defs>
        <pattern id="hatch" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="var(--line-bright)" strokeWidth="0.5"/>
        </pattern>
      </defs>

      {/* GPU container */}
      <rect x={L.gpu.x} y={L.gpu.y} width={L.gpu.w} height={L.gpu.h}
            fill="rgba(109,240,163,0.015)"
            stroke="var(--line-bright)"
            strokeDasharray="3 3"
            onClick={() => onSelect('gpu')}
            style={{ cursor: 'pointer' }}/>
      <text x={L.gpu.x + 12} y={L.gpu.y + 22}
            className="blk-sub" fill="var(--green-dim)">gpu_core_min · custom 32-bit isa</text>
      <text x={L.gpu.x + 12} y={L.gpu.y + 40}
            className="blk-label" fill="var(--green)">GPU CORE</text>

      {/* Wires (drawn under blocks) */}
      {WIRES.map(w => <Wire key={w.id} wire={w} activity={activity} dotPhase={dotPhase}/>)}

      {/* Top row */}
      <Block id="net_in" rect={L.netIn} label="NET IN"
             sub="64+8b" kicker="ingress"
             active={isActive('ingress')} hot={isHot('net_in')}
             selected={isSel('net_in')} onSelect={onSelect}/>
      <Block id="fifo" rect={L.fifo} label="CONVERTIBLE FIFO  ·  FEATURE BRAM"
             sub="256 × 72   ·   head/tail · packet · feature memory"
             kicker="convertible_fifo · feature_bram"
             active={isActive('feat_io') || isActive('ingress') || isActive('egress')}
             hot={isHot('fifo')}
             selected={isSel('fifo')} onSelect={onSelect}>
        {/* DATA IN badge — lit once a packet has been captured into Feature BRAM */}
        <g transform={`translate(${L.fifo.x + L.fifo.w - 110}, ${L.fifo.y + 10})`}>
          <rect x={0} y={0} width={100} height={18}
                fill={dataLoaded ? 'rgba(109,240,163,0.16)' : 'var(--bg-2)'}
                stroke={dataLoaded ? 'var(--green)' : 'var(--line-bright)'}
                strokeWidth="1"
                style={dataLoaded ? { filter: 'drop-shadow(0 0 5px rgba(109,240,163,0.7))' } : {}}/>
          <circle cx={10} cy={9} r={3}
                  fill={dataLoaded ? 'var(--green)' : 'var(--fg-mute)'}
                  style={dataLoaded ? { filter: 'drop-shadow(0 0 4px var(--green))' } : {}}>
            {dataLoaded && <animate attributeName="opacity" values="1;0.35;1" dur="1s" repeatCount="indefinite"/>}
          </circle>
          <text x={20} y={12}
                fontFamily="JetBrains Mono" fontSize="9"
                letterSpacing="0.14em"
                fill={dataLoaded ? 'var(--green)' : 'var(--fg-mute)'}>
            {dataLoaded ? 'PKT_READY · DATA IN' : 'PKT_READY · 0'}
          </text>
        </g>
        {/* Cells inside FIFO to show packet arrival */}
        <g>
          {Array.from({ length: 24 }, (_, i) => {
            const cw = (L.fifo.w - 24) / 24;
            const x = L.fifo.x + 12 + i * cw;
            const y = L.fifo.y + L.fifo.h - 18;
            const filled = i < (packetX || 0);
            return <rect key={i} x={x + 1} y={y} width={cw - 2} height={10}
                          fill={filled ? 'var(--green)' : 'var(--bg-2)'}
                          opacity={filled ? 0.7 : 1}
                          stroke="var(--line)" strokeWidth="0.5"/>;
          })}
        </g>
      </Block>
      <Block id="net_out" rect={L.netOut} label="NET OUT"
             sub="64+8b" kicker="egress"
             active={isActive('egress')} hot={isHot('net_out')}
             selected={isSel('net_out')} onSelect={onSelect}/>

      {/* Host rail */}
      <Block id="host" rect={L.host} label="" sub=""
             active={isActive('host')} selected={isSel('host')} onSelect={onSelect}>
        <text x={cx(L.host)} y={L.host.y + 26}
              textAnchor="middle" className="blk-sub">host</text>
        <text x={cx(L.host)} y={L.host.y + 44}
              textAnchor="middle" className="blk-label" style={{fontSize: 11}}>PCI</text>
        <text x={cx(L.host)} y={L.host.y + 64}
              textAnchor="middle" className="blk-sub">register</text>
        <text x={cx(L.host)} y={L.host.y + 78}
              textAnchor="middle" className="blk-sub">interface</text>
        <text x={cx(L.host)} y={L.host.y + 110}
              textAnchor="middle" className="blk-sub" fill="var(--green-dim)">6 sw  ·  5 hw</text>
        {/* register dots */}
        {Array.from({ length: 11 }).map((_, i) => (
          <rect key={i} x={cx(L.host) - 24} y={L.host.y + 140 + i * 18}
                width={48} height={12}
                fill="var(--bg-2)" stroke="var(--line)"/>
        ))}
        {['cmd','addr','wd_lo','wd_hi','wd_ctrl','sel','status','rd_lo','rd_hi','rd_ctrl','ptrs'].map((nm, i) => (
          <text key={nm} x={cx(L.host)} y={L.host.y + 149 + i * 18}
                textAnchor="middle"
                fontFamily="JetBrains Mono" fontSize="8"
                fill={i < 6 ? 'var(--blue)' : 'var(--amber)'}>{nm}</text>
        ))}
      </Block>

      {/* ARM */}
      <Block id="arm" rect={L.arm} label="ARM CPU"
             kicker="arm_cpu_wrapper · 5-stage · 4-thread"
             sub="T0 workload  ·  T1/T2/T3 halt"
             active={isActive('arm_run')} hot={isHot('arm')}
             selected={isSel('arm')} onSelect={onSelect}>
        <ThreadDots rect={L.arm} t={threadT}/>
      </Block>

      {/* GPU sub-blocks */}
      <Block id="gpu_fsm" rect={L.gpuFsm} label="FSM"
             kicker="9 states"
             active={isActive('gpu_run')}
             onSelect={() => onSelect('gpu')}>
        <FsmDots rect={L.gpuFsm} current={fsmState}/>
      </Block>
      <Block id="gpu_imem" rect={L.gpuImem} label="IMEM"
             sub="32 × 32 bit"
             active={isActive('fetch')}
             onSelect={() => onSelect('gpu')}/>
      <Block id="regfile" rect={L.gpuRf} label="REGFILE"
             kicker="8 × 64 bit"
             sub=""
             active={isActive('decode') || isActive('exec_alu') || isActive('exec_mac') || isActive('exec_mem')}
             hot={isHot('regfile')}
             selected={isSel('regfile')}
             onSelect={onSelect}>
        {/* register cells */}
        {Array.from({ length: 8 }).map((_, i) => {
          const x = L.gpuRf.x + 12;
          const y = L.gpuRf.y + 36 + i * 14;
          return (
            <g key={i}>
              <rect x={x} y={y} width={L.gpuRf.w - 24} height={11}
                    fill={i === 0 ? 'var(--bg-0)' : 'var(--bg-2)'}
                    stroke="var(--line)" strokeWidth="0.5"/>
              <text x={x + 6} y={y + 8}
                    fontFamily="JetBrains Mono" fontSize="8"
                    fill={i === 0 ? 'var(--fg-mute)' : 'var(--fg-dim)'}>R{i}</text>
              <text x={x + L.gpuRf.w - 30} y={y + 8} textAnchor="end"
                    fontFamily="JetBrains Mono" fontSize="8"
                    fill={i === 0 ? 'var(--fg-mute)' : 'var(--green-dim)'}>
                {i === 0 ? '0x0000_0000_0000_0000' : '64b'}
              </text>
            </g>
          );
        })}
      </Block>
      <Block id="gpu_alu" rect={L.gpuAlu} label="ALU"
             sub="4 × INT16"
             active={isActive('exec_alu')}
             onSelect={() => onSelect('gpu')}/>
      <Block id="gpu_ldst" rect={L.gpuLdst} label="LD/ST"
             sub="byte-addr → 72b"
             active={isActive('exec_mem') || isActive('feat_io') || isActive('weight_rd') || isActive('bias_rd')}
             onSelect={() => onSelect('gpu')}/>
      <Block id="tensor" rect={L.gpuTensor} label="TENSOR UNIT"
             kicker="4 × bf16 mac · 3-stage"
             active={isActive('exec_mac')}
             hot={isHot('tensor')}
             selected={isSel('tensor')} onSelect={onSelect}>
        <MacLanes rect={L.gpuTensor} lit={macLit} values={macValues}/>
      </Block>

      {/* Memories */}
      <Block id="weight" rect={L.weight} label="WEIGHT BRAM"
             kicker="dual-port · 256×72"
             sub="zone [11:10]=01"
             active={isActive('weight_rd')} hot={isHot('weight')}
             selected={isSel('weight')} onSelect={onSelect}>
        <rect x={L.weight.x + 14} y={L.weight.y + 56} width={L.weight.w - 28} height={56}
              fill="url(#hatch)" opacity="0.5"/>
      </Block>
      <Block id="bias" rect={L.bias} label="BIAS ROM"
             kicker="initial-block init"
             sub="zone [11:10]=11"
             active={isActive('bias_rd')} hot={isHot('bias')}
             selected={isSel('bias')} onSelect={onSelect}>
        <rect x={L.bias.x + 14} y={L.bias.y + 50} width={L.bias.w - 28} height={36}
              fill="url(#hatch)" opacity="0.4"/>
      </Block>

      {/* axis ticks for scale */}
      <g opacity={0.5}>
        {[0, 200, 400, 600, 800, 1000, 1200].map(x => (
          <g key={x}>
            <line x1={x} y1={612} x2={x} y2={616} stroke="var(--fg-mute)"/>
            <text x={x} y={608} textAnchor="middle"
                  fontFamily="JetBrains Mono" fontSize="7"
                  fill="var(--fg-mute)">{x}</text>
          </g>
        ))}
      </g>
    </svg>
  );
}

window.Diagram = Diagram;
window.HITS = HITS;
