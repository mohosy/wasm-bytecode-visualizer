const sourceEl = document.getElementById("source");
const compileBtn = document.getElementById("compile");
const stepBtn = document.getElementById("step");
const runBtn = document.getElementById("run");
const resetBtn = document.getElementById("reset");

const bytecodeEl = document.getElementById("bytecode");
const vmStateEl = document.getElementById("vmState");
const outputEl = document.getElementById("output");
const statusEl = document.getElementById("status");
const traceCanvas = document.getElementById("trace");
const traceCtx = traceCanvas.getContext("2d");

const OPS = new Set(["push", "add", "sub", "mul", "div", "store", "load", "jmp", "jz", "print", "halt"]);
let bytecode = [];
let vm = null;
let trace = [];

function resizeTrace() {
  const rect = traceCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  traceCanvas.width = Math.floor(rect.width * dpr);
  traceCanvas.height = Math.floor(rect.height * dpr);
  traceCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function parseProgram(src) {
  const raw = src.split(/\r?\n/);
  const lines = raw
    .map((line, idx) => ({ text: line.trim(), line: idx + 1 }))
    .filter((x) => x.text && !x.text.startsWith("#"));

  const labels = new Map();
  const noLabel = [];

  lines.forEach((entry) => {
    if (entry.text.endsWith(":")) {
      const label = entry.text.slice(0, -1);
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(label)) {
        throw new Error(`Invalid label '${label}' at line ${entry.line}`);
      }
      if (labels.has(label)) {
        throw new Error(`Duplicate label '${label}' at line ${entry.line}`);
      }
      labels.set(label, noLabel.length);
      return;
    }

    noLabel.push(entry);
  });

  const program = noLabel.map((entry, ip) => {
    const parts = entry.text.split(/\s+/);
    const op = parts[0].toLowerCase();
    const arg = parts.slice(1).join(" ");

    if (!OPS.has(op)) {
      throw new Error(`Unknown opcode '${op}' at line ${entry.line}`);
    }

    if (op === "push") {
      const value = Number(arg);
      if (Number.isNaN(value)) {
        throw new Error(`push requires numeric argument at line ${entry.line}`);
      }
      return { ip, op, arg: value, line: entry.line };
    }

    if (op === "store" || op === "load" || op === "jmp" || op === "jz") {
      if (!arg) throw new Error(`${op} requires argument at line ${entry.line}`);
      return { ip, op, arg, line: entry.line };
    }

    if (parts.length > 1) {
      throw new Error(`Opcode '${op}' does not take argument at line ${entry.line}`);
    }

    return { ip, op, arg: null, line: entry.line };
  });

  program.forEach((ins) => {
    if (ins.op === "jmp" || ins.op === "jz") {
      if (!labels.has(ins.arg)) {
        throw new Error(`Unknown label '${ins.arg}' referenced at line ${ins.line}`);
      }
      ins.arg = labels.get(ins.arg);
    }
  });

  return program;
}

function createVM(program) {
  return {
    program,
    ip: 0,
    stack: [],
    vars: Object.create(null),
    output: [],
    halted: false,
    steps: 0
  };
}

function pop2(state) {
  if (state.stack.length < 2) throw new Error("Stack underflow");
  const b = state.stack.pop();
  const a = state.stack.pop();
  return [a, b];
}

function stepVM(state) {
  if (state.halted) return;
  if (state.ip < 0 || state.ip >= state.program.length) {
    state.halted = true;
    return;
  }

  const ins = state.program[state.ip];
  state.steps += 1;

  switch (ins.op) {
    case "push":
      state.stack.push(ins.arg);
      state.ip += 1;
      break;
    case "add": {
      const [a, b] = pop2(state);
      state.stack.push(a + b);
      state.ip += 1;
      break;
    }
    case "sub": {
      const [a, b] = pop2(state);
      state.stack.push(a - b);
      state.ip += 1;
      break;
    }
    case "mul": {
      const [a, b] = pop2(state);
      state.stack.push(a * b);
      state.ip += 1;
      break;
    }
    case "div": {
      const [a, b] = pop2(state);
      state.stack.push(a / b);
      state.ip += 1;
      break;
    }
    case "store":
      if (!state.stack.length) throw new Error("Stack underflow for store");
      state.vars[ins.arg] = state.stack.pop();
      state.ip += 1;
      break;
    case "load":
      if (!(ins.arg in state.vars)) throw new Error(`Undefined variable '${ins.arg}'`);
      state.stack.push(state.vars[ins.arg]);
      state.ip += 1;
      break;
    case "jmp":
      state.ip = ins.arg;
      break;
    case "jz": {
      if (!state.stack.length) throw new Error("Stack underflow for jz");
      const cond = state.stack.pop();
      state.ip = cond === 0 ? ins.arg : state.ip + 1;
      break;
    }
    case "print":
      if (!state.stack.length) throw new Error("Stack underflow for print");
      state.output.push(String(state.stack.pop()));
      state.ip += 1;
      break;
    case "halt":
      state.halted = true;
      break;
    default:
      throw new Error(`Unsupported opcode '${ins.op}'`);
  }

  trace.push({
    step: state.steps,
    ip: state.ip,
    stackDepth: state.stack.length
  });
  if (trace.length > 300) trace.shift();
}

function drawTrace() {
  resizeTrace();
  const w = traceCanvas.clientWidth;
  const h = traceCanvas.clientHeight;
  const pad = { t: 18, r: 12, b: 22, l: 36 };

  traceCtx.fillStyle = "#09111b";
  traceCtx.fillRect(0, 0, w, h);

  if (!trace.length) return;

  const maxStack = Math.max(5, ...trace.map((x) => x.stackDepth));
  const maxIp = Math.max(5, ...trace.map((x) => x.ip));

  function x(i) {
    return pad.l + (i / Math.max(1, trace.length - 1)) * (w - pad.l - pad.r);
  }

  function yStack(v) {
    return h - pad.b - (v / maxStack) * (h - pad.t - pad.b);
  }

  function yIp(v) {
    return h - pad.b - (v / maxIp) * (h - pad.t - pad.b);
  }

  traceCtx.strokeStyle = "#1e3650";
  for (let i = 0; i <= 4; i += 1) {
    const yy = pad.t + (i / 4) * (h - pad.t - pad.b);
    traceCtx.beginPath();
    traceCtx.moveTo(pad.l, yy);
    traceCtx.lineTo(w - pad.r, yy);
    traceCtx.stroke();
  }

  traceCtx.beginPath();
  trace.forEach((row, i) => {
    const xx = x(i);
    const yy = yStack(row.stackDepth);
    if (i === 0) traceCtx.moveTo(xx, yy);
    else traceCtx.lineTo(xx, yy);
  });
  traceCtx.strokeStyle = "#85f0c8";
  traceCtx.lineWidth = 2;
  traceCtx.stroke();

  traceCtx.beginPath();
  trace.forEach((row, i) => {
    const xx = x(i);
    const yy = yIp(row.ip);
    if (i === 0) traceCtx.moveTo(xx, yy);
    else traceCtx.lineTo(xx, yy);
  });
  traceCtx.strokeStyle = "#ffb07a";
  traceCtx.lineWidth = 1.6;
  traceCtx.stroke();

  traceCtx.fillStyle = "#d6e5f8";
  traceCtx.font = "11px JetBrains Mono, monospace";
  traceCtx.fillText("stack depth (green) / instruction pointer (orange)", 8, 13);
}

function render() {
  bytecodeEl.textContent = bytecode.length
    ? bytecode.map((ins) => `${String(ins.ip).padStart(2, "0")}  ${ins.op.toUpperCase()}${ins.arg !== null ? " " + ins.arg : ""}`).join("\n")
    : "(not compiled)";

  if (!vm) {
    vmStateEl.textContent = "(vm not initialized)";
    outputEl.textContent = "";
  } else {
    vmStateEl.textContent = [
      `ip: ${vm.ip}`,
      `halted: ${vm.halted}`,
      `steps: ${vm.steps}`,
      `stack: [${vm.stack.join(", ")}]`,
      `vars: ${JSON.stringify(vm.vars, null, 2)}`
    ].join("\n");
    outputEl.textContent = vm.output.join("\n") || "(no output yet)";
  }

  drawTrace();
}

function setStatus(message, ok = true) {
  statusEl.innerHTML = `<strong>Status:</strong> ${ok ? "ok" : "error"}<br>${message}`;
}

function compileProgram() {
  try {
    bytecode = parseProgram(sourceEl.value);
    vm = createVM(bytecode);
    trace = [];
    setStatus(`compiled ${bytecode.length} instructions from source`, true);
    render();
  } catch (err) {
    setStatus(err.message, false);
  }
}

function stepProgram() {
  try {
    if (!vm) compileProgram();
    if (!vm) return;
    stepVM(vm);
    render();
    if (vm.halted) setStatus("program halted", true);
  } catch (err) {
    setStatus(err.message, false);
  }
}

function runProgram() {
  try {
    if (!vm) compileProgram();
    if (!vm) return;

    let guard = 0;
    while (!vm.halted && guard < 5000) {
      stepVM(vm);
      guard += 1;
    }

    if (guard >= 5000) {
      throw new Error("Execution guard limit reached (possible infinite loop)");
    }

    render();
    setStatus(`execution complete in ${vm.steps} steps`, true);
  } catch (err) {
    setStatus(err.message, false);
  }
}

function resetVM() {
  if (!bytecode.length) {
    compileProgram();
    return;
  }
  vm = createVM(bytecode);
  trace = [];
  render();
  setStatus("vm reset", true);
}

compileBtn.addEventListener("click", compileProgram);
stepBtn.addEventListener("click", stepProgram);
runBtn.addEventListener("click", runProgram);
resetBtn.addEventListener("click", resetVM);
window.addEventListener("resize", drawTrace);

compileProgram();
