// Architecture data — block definitions, ISA, sample program, and animation phases.
// Pulled from the actual RTL files (gpu_core_min.v, tensor_unit.v, isa_defines.vh,
// fifo_top.v, arm_cpu_wrapper.v, etc.) so the panel content is RTL-accurate.

const BLOCKS = {
  overview: {
    id: 'overview',
    name: 'Network-Attached ML Inference Accelerator',
    file: 'fifo_top.v · tsunami MLP demo',
    blurb: 'A NetFPGA-class SoC running a BF16 multilayer-perceptron forward pass on packets in flight. Use case: tsunami prediction — another machine packs 46 features (epicenter lat/lon, magnitude, depth, …) into a NetFPGA packet; this chip ingests it, runs MLP inference, and returns a probability. Two parallel planes: the DATA plane (NET → FIFO → GPU → NET) carries packets and computation; the CONTROL plane (Host PCI + ARM) configures, kicks off jobs, and does pre/post-processing. ARM is intentionally bypassed from the packet path.',
    rows: [
      ['data plane', 'NET → FIFO → GPU → NET'],
      ['control plane', 'Host PCI + ARM (bypass)'],
      ['model', '4-layer BF16 MLP'],
      ['features', '46 (BF16, pre-encoded)'],
      ['data width', '64-bit (BF16×4 / INT16×4)'],
      ['memories', 'feature / weight / bias'],
    ],
    chips: ['fifo_top', 'gpu_core_min', 'tensor_unit', 'arm_cpu_wrapper'],
  },
  net_in: {
    id: 'net_in',
    name: 'Network Ingress',
    file: 'fifo_top.v · user_data_path.v',
    blurb: 'NetFPGA reference-style 64-bit datapath. Packets arrive with an 8-bit ctrl sideband marking SOP/EOP. When fifo_mode==2\'b11 the ingress writes into the convertible FIFO; in 2\'b00 (bypass) it hairpins straight to egress.',
    rows: [
      ['bus width', '64 bit + 8 ctrl'],
      ['handshake', 'in_wr / in_rdy'],
      ['mode select', 'fifo_mode = sw_cmd[1:0]'],
      ['bypass', 'mode 2\'b00 → out'],
      ['enqueue', 'mode 2\'b11 → FIFO'],
    ],
  },
  fifo: {
    id: 'fifo',
    name: 'Convertible FIFO + Feature BRAM',
    file: 'convertible_fifo.v · feature_bram.v',
    blurb: 'The shared workbench. In FIFO_IN mode it captures packets word-by-word using the 8-bit ctrl sideband (ctrl≠0 marks SOP/EOP); in PROC mode the same BRAM is the GPU\'s feature memory. ARM cannot see this memory — by design. The GPU\'s LD64/ST64 read features and write back inference results.',
    rows: [
      ['depth × width', '256 × 72 bit'],
      ['head / tail', 'hw_pointers reg'],
      ['pkt_ready', 'set on EOP'],
      ['port a (gpu)', 'bram_addr / wdata / we'],
      ['port b (host)', 'sw_proc_addr[9:2]'],
      ['address zone', '[11:10] == 2\'b00'],
    ],
    chips: ['fifo_mode', 'pkt_ready', 'pkt_len'],
  },
  net_out: {
    id: 'net_out',
    name: 'Network Egress',
    file: 'fifo_top.v',
    blurb: 'Egress is a simple mux on out_data / out_ctrl / out_wr — either bypass passthrough or the FIFO\'s drain stream. Backpressured by out_rdy.',
    rows: [
      ['mux', 'fifo_mode == 2\'b00 ? in : fifo'],
      ['handshake', 'out_wr / out_rdy'],
    ],
  },
  arm: {
    id: 'arm',
    name: 'ARM CPU — 4-thread interleaved',
    file: 'arm_cpu_wrapper.v · arm_pipeline.v',
    blurb: 'The general-purpose helper. ARM is NOT on the packet path — it runs in parallel and can\'t access Feature BRAM. Its job is everything the GPU can\'t do: control flow, branching, header parsing, threshold checks, alert decisions. Lab-10 demo runs a DMEM[i]++ proof-of-life loop; the real role is pre/post-processing alongside inference. 4 threads are statically interleaved through the 5-stage pipeline so each sees a hazard-free sequential view.',
    rows: [
      ['threads', 'T0 / T1 / T2 / T3'],
      ['stages', 'IF · ID · EX · MEM · WB'],
      ['imem', '512×32 (port b host-write)'],
      ['dmem', '256×32 (port b host-rw)'],
      ['halt detect', 'pc_t0 ≥ 9\'d8 + 600 cyc'],
      ['done gating', '~prog_en'],
    ],
    chips: ['T0', 'T1', 'T2', 'T3'],
  },
  gpu: {
    id: 'gpu',
    name: 'GPU Core',
    file: 'gpu_core_min.v',
    blurb: 'The inference engine. Custom 32-bit ISA, 9-state FSM, 4 parallel BF16 MAC lanes — designed to do one thing fast: MLP forward pass. For each output neuron the kernel loops LDB64 (bias) → LD64 (features) → LDW64 (weights) → BF_MAC (4 lanes) → … → RELU → ST64 (result back to Feature BRAM).',
    rows: [
      ['fsm states', '9'],
      ['regfile', '8 × 64-bit'],
      ['imem', '32 × 32-bit'],
      ['alu lanes', '4 × INT16'],
      ['tensor lanes', '4 × BF16 MAC'],
      ['prog_len', '17 instr'],
    ],
    chips: ['IDLE', 'FETCH', 'DECODE', 'EXEC', 'MEM', 'WB', 'DONE'],
  },
  regfile: {
    id: 'regfile',
    name: 'GPU Register File',
    file: 'gpu_regfile_min.v',
    blurb: 'Eight 64-bit GPRs (R0 hardwired to zero, written-to writes are ignored). Two read ports for Rs1/Rs2 plus a third read for the source-of-Rd (used by ST64 — the destination acts as the data source). Single write port, written in the WB stage.',
    rows: [
      ['regs', 'R0..R7 — 64 bit'],
      ['read ports', 'rs1, rs2, rs3, rd_src'],
      ['write port', '1 (WB stage)'],
      ['r0', 'tied to 64\'d0'],
    ],
  },
  tensor: {
    id: 'tensor',
    name: 'Tensor Unit — 4× BF16 MAC',
    file: 'tensor_unit.v · bf16_mac.v',
    blurb: 'Four parallel pipelined BF16 multiply-accumulate units. Each lane is a 3-stage pipeline (multiply → align/add → normalize/round). A 3-bit shift register tracks the start pulse through the pipe and produces busy/done. The FSM stalls in S_MEM until done asserts.',
    rows: [
      ['lanes', '4 (rs1[i*16+:16] / rs2 / rs3)'],
      ['latency', '3 cycles'],
      ['busy', 'start | shift[1:0]'],
      ['done', 'shift[2]'],
      ['result', '{mac3, mac2, mac1, mac0}'],
      ['format', 'bfloat16 (1·8·7)'],
    ],
    chips: ['LANE0', 'LANE1', 'LANE2', 'LANE3'],
  },
  weight: {
    id: 'weight',
    name: 'Weight BRAM',
    file: 'weight_bram.v',
    blurb: 'Dual-port 256×72 weight memory. Port A is read-only at runtime by the GPU core (LDW64). Port B is host-writable for pre-loading parameters. The GPU never writes here.',
    rows: [
      ['depth × width', '256 × 72 bit'],
      ['port a', 'gpu_weight_addr (RO)'],
      ['port b', 'host wdata (RW)'],
      ['address zone', '[11:10] == 2\'b01'],
      ['issued by', 'OP_LDW64'],
    ],
  },
  bias: {
    id: 'bias',
    name: 'Bias ROM',
    file: 'bias_bram.v',
    blurb: 'A read-only ROM seeded by an initial block at synthesis. GPU reads via OP_LDB64; the host can read back for verification but cannot write. Address zone [11:10]==2\'b11.',
    rows: [
      ['type', 'ROM (initial block)'],
      ['port a', 'gpu_bias_addr (RO)'],
      ['port b', 'host readback'],
      ['issued by', 'OP_LDB64'],
    ],
  },
  host: {
    id: 'host',
    name: 'Host Register Interface',
    file: 'fifo_top.v · generic_regs',
    blurb: '6 software registers and 5 hardware registers expose the chip to the host CPI bus. sw_cmd kicks off ARM/GPU runs, sw_proc_addr selects a memory zone via bits [11:10], and sw_wdata_{lo,hi,ctrl} carry the 72-bit BRAM payload. Edge-detected start pulses prevent retriggers.',
    rows: [
      ['sw regs', '6 (cmd/addr/wdata×3/sel)'],
      ['hw regs', '5 (status/rdata×3/ptrs)'],
      ['arm_start', 'sw_cmd[3] rising'],
      ['gpu_start', 'sw_cmd[4] rising'],
      ['mode', 'sw_cmd[1:0]'],
    ],
  },
};

// Custom GPU ISA — exact opcodes from isa_defines.vh
const ISA = [
  ['NOP',      '000000', 'no operation'],
  ['READ_TID', '000001', 'Rd ← thread id'],
  ['LDI',      '000010', 'Rd ← imm (sign-ext)'],
  ['LD64',     '000011', 'Rd ← Feat[Rs+imm]'],
  ['ST64',     '000100', 'Feat[Rs+imm] ← Rd'],
  ['LDW64',    '000101', 'Rd ← Weight[Rs+imm]'],
  ['LDB64',    '000110', 'Rd ← Bias[Rs+imm]'],
  ['ADD_I16',  '010000', 'Rd ← Rs1 + Rs2 (×4)'],
  ['SUB_I16',  '010001', 'Rd ← Rs1 - Rs2 (×4)'],
  ['CMP_I16',  '010010', 'flag ← Rs1 < Rs2'],
  ['BF_MUL',   '100000', 'Rd ← Rs1 * Rs2 (BF16)'],
  ['BF_MAC',   '100001', 'Rd ← Rs1*Rs2 + Rs3'],
  ['RELU',     '100010', 'Rd ← max(0, Rs1)'],
  ['BRANCH',   '110000', 'PC ← PC + imm if flag'],
];

// Demo kernel — what the GPU runs in "Inference" mode.
// Roughly: load 4 BF16 weights, 4 features, 4 biases; MAC; ReLU; store.
const KERNEL = [
  { op: 'LDW64',   rd: 'R1', rs: 'R0', imm: '0x00', stage: 'weight', note: 'load weights' },
  { op: 'LD64',    rd: 'R2', rs: 'R0', imm: '0x00', stage: 'fifo',   note: 'load features' },
  { op: 'LDB64',   rd: 'R3', rs: 'R0', imm: '0x00', stage: 'bias',   note: 'load bias' },
  { op: 'BF_MAC',  rd: 'R4', rs: 'R1,R2,R3', imm: '',  stage: 'tensor', note: '4× BF16 MAC' },
  { op: 'RELU',    rd: 'R5', rs: 'R4', imm: '',     stage: 'alu',    note: 'activation' },
  { op: 'ST64',    rd: 'R5', rs: 'R0', imm: '0x40', stage: 'fifo',   note: 'store to feat' },
  { op: 'BRANCH',  rd: '',   rs: '',   imm: '-6',   stage: 'alu',    note: 'next batch' },
];

// 9-state GPU FSM
const FSM = ['IDLE','FETCH','FETCH_WAIT','DECODE','EXEC','MEM','MEM2','WB','DONE'];

// Role cards for the HR-interview narrative
const ROLES = [
  { id: 'fifo',   role: 'shared workbench',  one: 'Holds packets in, features for GPU, results going out.' },
  { id: 'gpu',    role: 'inference engine',  one: 'Runs the BF16 MLP forward pass \u2014 the actual ML work.' },
  { id: 'tensor', role: 'compute hot-spot',  one: '4 parallel BF16 MACs, the muscle of the GPU.' },
  { id: 'weight', role: 'model weights',     one: 'Trained MLP weights, loaded by host once per model.' },
  { id: 'bias',   role: 'model biases',      one: 'Hard-coded ROM, baked in at synthesis.' },
  { id: 'arm',    role: 'helper CPU',        one: 'Off the packet path. Does pre/post and control flow.' },
  { id: 'host',   role: 'orchestrator',      one: 'PCI registers \u2014 programs IMEMs and kicks off jobs.' },
  { id: 'net_in', role: 'ingress',           one: '64b+8b ctrl. Boundary words mark SOP / EOP.' },
  { id: 'net_out',role: 'egress',            one: 'Sends inference results back as a packet.' },
];

window.BLOCKS = BLOCKS;
window.ISA = ISA;
window.KERNEL = KERNEL;
window.FSM = FSM;
window.ROLES = ROLES;
