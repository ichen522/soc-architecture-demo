// Bottom strip — instruction trace showing kernel program with FSM stage moving across.

const { KERNEL } = window;

function Trace({ kernelIdx, fsmState, mode, cycle }) {
  // Display 7 instructions of the demo kernel.
  // The "active" instruction is kernelIdx, and the FSM state lights up which stage cell.
  const stageOrder = ['FETCH', 'DECODE', 'EXEC', 'MEM', 'WB'];
  const fsmToStage = {
    FETCH: 0, FETCH_WAIT: 0, DECODE: 1, EXEC: 2, MEM: 3, MEM2: 3, WB: 4, IDLE: -1, DONE: -1,
  };
  const activeStage = fsmToStage[fsmState] ?? -1;

  return (
    <footer>
      <div className="trace">
        <div className="trace-head">
          <span className="trace-title">instr trace · gpu kernel · {KERNEL.length} instr · prog_len = 17</span>
          <span style={{ flex: 1 }}/>
          <span className="mono" style={{ fontSize: 10, color: 'var(--fg-mute)', letterSpacing: '.12em' }}>
            cyc {String(Math.floor(cycle)).padStart(6, '0')}
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr 1fr 1fr 1fr', gap: 4 }}>
          {KERNEL.map((k, i) => {
            const isCur = i === kernelIdx;
            return (
              <div key={i} style={{
                border: '1px solid',
                borderColor: isCur ? 'var(--amber)' : 'var(--line)',
                background: isCur ? 'rgba(240,192,96,0.06)' : 'var(--bg-1)',
                padding: '6px 8px',
                fontFamily: 'JetBrains Mono',
                fontSize: 10,
                lineHeight: 1.5,
                position: 'relative',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: isCur ? 'var(--amber)' : 'var(--green-dim)' }}>{k.op}</span>
                  <span style={{ color: 'var(--fg-mute)' }}>{String(i).padStart(2, '0')}</span>
                </div>
                <div style={{ color: isCur ? 'var(--fg)' : 'var(--fg-dim)' }}>
                  {k.rd && <span>{k.rd}</span>}
                  {k.rs && <span>, {k.rs}</span>}
                  {k.imm && <span>, {k.imm}</span>}
                </div>
                <div style={{ color: 'var(--fg-mute)', fontSize: 9, marginTop: 2 }}>{k.note}</div>
                {/* Stage strip */}
                <div style={{ display: 'flex', gap: 1, marginTop: 6 }}>
                  {stageOrder.map((s, si) => (
                    <div key={s} style={{
                      flex: 1, height: 4,
                      background: isCur && si === activeStage ? 'var(--amber)' : 'var(--bg-3)',
                      boxShadow: isCur && si === activeStage ? '0 0 4px var(--amber)' : 'none',
                    }}/>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div className="legend">
        <div style={{ marginBottom: 6, color: 'var(--fg)', letterSpacing: '.14em', textTransform: 'uppercase', fontSize: 10 }}>
          legend
        </div>
        <div><span className="swatch" style={{background:'var(--green)'}}/><strong>active</strong> data flowing</div>
        <div><span className="swatch" style={{background:'var(--amber)'}}/><strong>hot</strong> selected / executing</div>
        <div><span className="swatch" style={{background:'var(--blue)'}}/>host control plane</div>
        <div><span className="swatch" style={{background:'var(--fg-mute)'}}/>idle bus</div>
        <div style={{ marginTop: 8, color: 'var(--fg-mute)' }}>click any block on the canvas to inspect.</div>
      </div>
    </footer>
  );
}

window.Trace = Trace;
