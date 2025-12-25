// App.jsx — Refactored: focus kept on current input in PropertiesPanel
// - Extracted a reusable focus keeper hook (useFocusKeeper)
// - Centralized event stoppers to prevent React Flow from stealing focus
// - Tidied constants/utilities; removed unused code; fixed duplicate data-fid

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  Handle,
  Position,
} from "reactflow";
import "reactflow/dist/style.css";

/**************************** Utilities & Constants ***************************/
const GROUP_HUES = {
  common: 220,
  sprinklers: 200,
  pipes: 140,
  fittings: 270,
  valves: 30,
  accessories: 50,
};

const groupOfKind = (kind = "") => {
  const k = kind.toLowerCase();
  if (k.startsWith("inject") || k.startsWith("debug")) return "common";
  if (k.startsWith("sprinkler")) return "sprinklers";
  if (k.startsWith("pipe")) return "pipes";
  if (k.startsWith("elbow") || k.startsWith("tee") || k.startsWith("reducer"))
    return "fittings";
  if (k.startsWith("valve") || k.startsWith("check")) return "valves";
  if (k.startsWith("filter") || k.startsWith("flow") || k.startsWith("pressure"))
    return "accessories";
  return "common";
};

const hashStr = (s = "") => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};

const colorFor = (kind, label) => {
  const hue = GROUP_HUES[groupOfKind(kind)] ?? 220;
  const h = hashStr(String(label || kind));
  const s = 70 + (h % 12);
  const lBG = 92 - (h % 10);
  const lBD = 45 + (h % 10);
  return { bg: `hsl(${hue} ${s}% ${lBG}%)`, border: `hsl(${hue} ${s}% ${lBD}%)` };
};

const makeHandleLeft = (color) => ({
  width: 20,
  height: 20,
  borderRadius: "50%",
  background: "#fff",
  border: `3px solid ${color}`,
  boxShadow: "0 0 0 4px rgba(0,0,0,0.12)",
  left: -10,
});
const makeHandleRight = (color) => ({
  width: 20,
  height: 20,
  borderRadius: "50%",
  background: "#fff",
  border: `3px solid ${color}`,
  boxShadow: "0 0 0 4px rgba(0,0,0,0.12)",
  right: -10,
});

const DEFAULTS = {
  sprinkler360: { flow_lph: 600, pressure_bar: 1.5, pipe_mm: 25 },
  sprinkler180: { flow_lph: 600, pressure_bar: 1.5, pipe_mm: 25 },
  pipePVC: { pipe_mm: 24, L_m: 1, C: 150 },
  pipePE: { pipe_mm: 25, L_m: 1, C: 140 },
};

const GROUPS = [
  {
    key: "common",
    title: "Common",
    color: "#64748b",
    items: [
      { kind: "inject", label: "Inject" },
      { kind: "debug", label: "Debug" },
    ],
  },
  {
    key: "sprinklers",
    title: "Sprinklers",
    color: "#38bdf8",
    items: [
      { kind: "sprinkler360", label: "Sprinkler 360°" },
      { kind: "sprinkler180", label: "Sprinkler 180°" },
      { kind: "sprinklerMicro", label: "Micro Sprinkler" },
    ],
  },
  {
    key: "pipes",
    title: "Pipes",
    color: "#22c55e",
    items: [
      { kind: "pipePVC", label: "PVC Pipe" },
      { kind: "pipe32", label: 'PVC Ø32 (1¼")' },
      { kind: "pipePE", label: "PE Pipe" },
    ],
  },
  {
    key: "valves",
    title: "Valves",
    color: "#fb923c",
    items: [
      { kind: "valve25", label: "Valve DN25" },
      { kind: "valve40", label: "Valve DN40" },
      { kind: "checkValve", label: "Check Valve" },
    ],
  },
];

const stopAll = (e) => e.stopPropagation();
const num = (v, fallback = 0) => {
  const x = typeof v === "string" ? v.trim() : v;
  const n = x === "" || x === null || x === undefined ? NaN : Number(x);
  return Number.isFinite(n) ? n : fallback;
};

/******************************* Custom Nodes *********************************/
function DeviceNode({ data, selected }) {
  const { bg, border } = colorFor(data.kind, data.label);
  const emoji = data.emoji || "🔹";
  return (
    <div
      style={{
        background: bg,
        border: `${selected ? 3 : 2}px solid ${border}`,
        borderRadius: 16,
        padding: "12px 14px",
        minWidth: 180,
        boxShadow: selected ? "0 0 0 3px rgba(37, 99, 235, 0.25)" : "0 1px 3px rgba(0,0,0,.08)",
      }}
    >
      <Handle id="in" type="target" position={Position.Left} style={makeHandleLeft(border)} />
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontSize: 18 }}>{emoji}</div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.65 }}>
            {(data.kind || "NODE").toUpperCase()}
          </div>
          <div style={{ fontSize: 16, fontWeight: selected ? 900 : 800 }}>{data.label || "Untitled"}</div>
        </div>
      </div>
      <Handle id="out" type="source" position={Position.Right} style={makeHandleRight(border)} />
    </div>
  );
}
function DebugNode({ data, selected }) {
  const { bg, border } = colorFor(data.kind, data.label);
  const emoji = data.emoji || "🐞";
  return (
    <div
      style={{
        background: bg,
        border: `${selected ? 3 : 2}px solid ${border}`,
        borderRadius: 16,
        padding: "12px 14px",
        minWidth: 180,
        boxShadow: selected ? "0 0 0 3px rgba(37, 99, 235, 0.25)" : "0 1px 3px rgba(0,0,0,.08)",
      }}
    >
      {/* Only input (target) handle; no output handle */}
      <Handle id="in" type="target" position={Position.Left} style={makeHandleLeft(border)} />
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontSize: 18 }}>{emoji}</div>
        <div>
          <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.65 }}>
            {(data.kind || "DEBUG").toUpperCase()}
          </div>
          <div style={{ fontSize: 16, fontWeight: 800 }}>{data.label || "Debug"}</div>
        </div>
      </div>
      {/* No source handle here */}
    </div>
  );
}
const nodeTypes = { device: DeviceNode, debug: DebugNode };

/**************************** Focus Keeper Hook *******************************/
/**
 * Keeps focus on the exact input the user is interacting with across re-renders.
 * Usage in PropertiesPanel inputs/selects:
 *  - data-fid="unique-id"
 *  - ref={bindFieldRef("unique-id")}
 *  - onFocusCapture={onFocusCaptureField}
 *  - onInput={onInputCaptureField}
 */
function useFocusKeeper(deps = []) {
  const [focusedFID, setFocusedFID] = useState(null);
  const caretRef = useRef({ fid: null, start: null, end: null });
  const fieldRefs = useRef(new Map()); // fid -> element

  const bindFieldRef = useCallback((fid) => (el) => {
    if (el) fieldRefs.current.set(fid, el);
    else fieldRefs.current.delete(fid);
  }, []);

  const onFocusCaptureField = useCallback((e) => {
    const fid = e.target.dataset.fid || null;
    setFocusedFID(fid);
    try {
      caretRef.current = {
        fid,
        start: e.target.selectionStart ?? null,
        end: e.target.selectionEnd ?? null,
      };
    } catch {}
  }, []);

  const onInputCaptureField = useCallback((e) => {
    const fid = e.target.dataset.fid || null;
    try {
      caretRef.current = {
        fid,
        start: e.target.selectionStart ?? null,
        end: e.target.selectionEnd ?? null,
      };
    } catch {}
  }, []);

  useEffect(() => {
    const fid = caretRef.current?.fid || focusedFID;
    if (!fid) return;
    const el = fieldRefs.current.get(fid);
    if (!el || document.activeElement === el) return;

    requestAnimationFrame(() => {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      if (
        typeof el.setSelectionRange === "function" &&
        caretRef.current?.fid === fid &&
        Number.isInteger(caretRef.current.start) &&
        Number.isInteger(caretRef.current.end)
      ) {
        try {
          el.setSelectionRange(caretRef.current.start, caretRef.current.end);
        } catch {}
      }
    });
  }, deps); // rerun when panel re-renders

  return { bindFieldRef, onFocusCaptureField, onInputCaptureField };
}

/******************************* Sidebar *************************************/
function Sidebar() {
  return (
    <div style={{ width: 240, borderRight: "1px solid #e5e7eb", padding: 10, background: "#fff", overflowY: "auto" }}>
      <h3 style={{ marginBottom: 8, fontWeight: 800 }}>Palette</h3>
      {GROUPS.map((g) => (
        <div key={g.key} style={{ marginBottom: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 12, margin: "6px 0" }}>
            <span style={{ display: "inline-block", width: 8, height: 8, background: g.color, borderRadius: 999, marginRight: 6 }} />
            {g.title}
          </div>
          <div style={{ display: "grid", gap: 6 }}>
            {g.items.map((it, idx) => {
              const c = colorFor(it.kind, it.label);
              return (
                <div
                  key={`${g.key}-${idx}`}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("application/reactflow", JSON.stringify(it))}
                  style={{ padding: "8px 10px", border: `2px solid ${c.border}`, borderLeft: `6px solid ${c.border}`,
                           borderRadius: 10, background: c.bg, cursor: "grab", userSelect: "none" }}
                >
                  <strong>{it.label}</strong>
                  <div style={{ fontSize: 11, opacity: 0.6 }}>{it.kind}</div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**************************** Debug / Properties *****************************/
function DebugPanel({ debugLog }) {
  return (
    <div style={{ width: 300, borderLeft: "1px solid #e5e7eb", padding: 10, background: "#fff", overflowY: "auto" }}>
      <h3 style={{ marginBottom: 8, fontWeight: 800 }}>Debug Panel</h3>
      {debugLog.map((l, i) => (
        <div key={i} style={{ fontSize: 12, fontFamily: "monospace", opacity: 0.8 }}>
          {l}
        </div>
      ))}
    </div>
  );
}

function PropertiesPanel({ node, setNodes, debugLog, depsForFocus, duplicateNode }) {
  const color = colorFor(node?.data.kind, node?.data.label);
  const { bindFieldRef, onFocusCaptureField, onInputCaptureField } = useFocusKeeper(depsForFocus);

  if (!node) return <DebugPanel debugLog={debugLog} />;

  const updateData = (field, val) => {
    setNodes((nds) => nds.map((n) => (n.id === node.id ? { ...n, data: { ...n.data, [field]: val } } : n)));
  };

  return (
    <div style={{ width: 300, borderLeft: "1px solid #e5e7eb", padding: 12, background: "#fff", overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <h3 style={{ fontWeight: 800, margin: 0 }}>Properties</h3>
        {node && (
          <button
            onClick={(e) => { e.stopPropagation(); duplicateNode(node.id); }}
            style={{ fontSize: 12, padding: "4px 8px", border: "1px solid #e5e7eb", borderRadius: 6, background: "#f8fafc", cursor: "pointer" }}
            title="Duplicate node (Ctrl+D)"
          >
            Duplicate
          </button>
        )}
      </div>
      <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 10 }}>Node ID: {node.id}</div>

      {/* Label */}
      <label style={{ fontSize: 12 }}>Label</label>
      <input
        type="text"
        value={node.data.label ?? ""}
        onChange={(e) => updateData("label", e.target.value)}
        onPointerDownCapture={stopAll}
        onKeyDown={stopAll}
        onFocusCapture={onFocusCaptureField}
        onInput={onInputCaptureField}
        data-fid="common-label"
        ref={bindFieldRef("common-label")}
        style={{ width: "100%", padding: 6, marginBottom: 10, border: `1px solid ${color.border}`, borderRadius: 8 }}
      />

      {/* Kind (read-only) */}
      <label style={{ fontSize: 12 }}>Kind</label>
      <input
        type="text"
        readOnly
        value={node.data.kind ?? ""}
        style={{ width: "100%", padding: 6, marginBottom: 14, border: `1px solid ${color.border}`, borderRadius: 8, background: "#f9fafb" }}
      />

      {/* ===== Sprinkler 360° ===== */}
      {node.data.kind === "sprinkler360" && (
        <>
          <label style={{ fontSize: 12 }}>อัตราการไหล (L/h)</label>
          <input
            type="number"
            step="any"
            value={node.data.flow_lph ?? ""}
            onChange={(e) => updateData("flow_lph", num(e.target.value, 0))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onWheel={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="spr360-flow_lph"
            ref={bindFieldRef("spr360-flow_lph")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>แรงดัน (bar)</label>
          <input
            type="number"
            step="any"
            value={node.data.pressure_bar ?? ""}
            onChange={(e) => updateData("pressure_bar", num(e.target.value, 0))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onWheel={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="spr360-pressure_bar"
            ref={bindFieldRef("spr360-pressure_bar")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>ขนาดท่อ (mm)</label>
          <select
            value={node.data.pipe_mm ?? 20}
            onChange={(e) => updateData("pipe_mm", num(e.target.value, 20))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onWheel={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="spr360-pipe_mm"
            ref={bindFieldRef("spr360-pipe_mm")}
            style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
          >
            <option value={20}>4หุน</option>
            <option value={25}>6หุน</option>
          </select>
        </>
      )}

      {/* ===== Sprinkler 180° ===== */}
      {node.data.kind === "sprinkler180" && (
        <>
          <label style={{ fontSize: 12 }}>อัตราการไหล (L/h)</label>
          <input
            type="number"
            step="any"
            value={node.data.flow_lph ?? ""}
            onChange={(e) => updateData("flow_lph", num(e.target.value, 0))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onWheel={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="spr180-flow_lph"
            ref={bindFieldRef("spr180-flow_lph")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>แรงดัน (bar)</label>
          <input
            type="number"
            step="any"
            value={node.data.pressure_bar ?? ""}
            onChange={(e) => updateData("pressure_bar", num(e.target.value, 0))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onWheel={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="spr180-pressure_bar"
            ref={bindFieldRef("spr180-pressure_bar")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>ขนาดท่อ (mm)</label>
          <select
            value={node.data.pipe_mm ?? 20}
            onChange={(e) => updateData("pipe_mm", num(e.target.value, 20))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onWheel={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="spr180-pipe_mm"
            ref={bindFieldRef("spr180-pipe_mm")}
            style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
          >
            <option value={20}>4หุน</option>
            <option value={25}>6หุน</option>
          </select>
        </>
      )}

      {/* ===== PVC Pipe (pipePVC) ===== */}
      {node.data.kind === "pipePVC" && (
        <>
          <label style={{ fontSize: 12 }}>ขนาดท่อ (mm)</label>
          <select
            value={node.data.pipe_mm ?? 20}
            onChange={(e) => updateData("pipe_mm", num(e.target.value, 20))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="pvc-pipe_mm"
            ref={bindFieldRef("pvc-pipe_mm")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          >
            <option value={20}>4หุน</option>
            <option value={24}>6หุน</option>
            <option value={32}>1นิ้ว</option>
            <option value={40}>1 1/4นิ้ว</option>
            <option value={46}>1 1/2นิ้ว</option>
            <option value={58}>2นิ้ว</option>
            <option value={72.5}>2 1/2นิ้ว</option>
            <option value={84.9}>3นิ้ว</option>
            <option value={108.8}>4นิ้ว</option>
            <option value={133.6}>5นิ้ว</option>
            <option value={157.5}>6นิ้ว</option>
          </select>

          <label style={{ fontSize: 12 }}>ความยาว (เมตร)</label>
          <input
            type="number"
            step="any"
            value={node.data.L_m ?? ""}
            onChange={(e) => updateData("L_m", num(e.target.value, 0))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="pvc-L_m"
            ref={bindFieldRef("pvc-L_m")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>ค่าจำเพาะ (C)</label>
          <input
            type="number"
            step="any"
            value={node.data.C ?? ""}
            onChange={(e) => updateData("C", num(e.target.value, 150))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="pvc-C"
            ref={bindFieldRef("pvc-C")}
            style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />
        </>
      )}

      {/* ===== PE Pipe (pipePE) ===== */}
      {node.data.kind === "pipePE" && (
        <>
          <label style={{ fontSize: 12 }}>ขนาดท่อ (mm)</label>
          <input
            type="number"
            step="any"
            value={node.data.pipe_mm ?? ""}
            onChange={(e) => updateData("pipe_mm", num(e.target.value, 20))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="pe-pipe_mm"
            ref={bindFieldRef("pe-pipe_mm")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>ความยาว (เมตร)</label>
          <input
            type="number"
            step="any"
            value={node.data.L_m ?? ""}
            onChange={(e) => updateData("L_m", num(e.target.value, 0))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="pe-L_m"
            ref={bindFieldRef("pe-L_m")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>ค่าจำเพาะ (C)</label>
          <input
            type="number"
            step="any"
            value={node.data.C ?? ""}
            onChange={(e) => updateData("C", num(e.target.value, 140))}
            onPointerDownCapture={stopAll}
            onKeyDown={stopAll}
            onFocusCapture={onFocusCaptureField}
            onInput={onInputCaptureField}
            data-fid="pe-C"
            ref={bindFieldRef("pe-C")}
            style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />
        </>
      )}

      <pre style={{ fontSize: 12, background: "#f1f5f9", padding: 8, borderRadius: 6, overflowX: "auto" }}>
        {JSON.stringify(node.data, null, 2)}
      </pre>
    </div>
  );
}

/********************************* App ***************************************/
export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [rfInstance, setRfInstance] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [debugLog, setDebugLog] = useState([]);
  const [selectedEdge, setSelectedEdge] = useState(null);

  const addLog = (msg) => setDebugLog((logs) => [...logs.slice(-49), `[${new Date().toLocaleTimeString()}] ${msg}`]);

  const onConnect = useCallback((p) => {
    setEdges((eds) => addEdge(p, eds));
    addLog(`Connected ${p.source} → ${p.target}`);
  }, [setEdges]);

  // Edge selection / delete on double click
  const clickTimeout = useRef(null);
  const onEdgeClick = useCallback((event, edge) => {
    event.stopPropagation();
    if (clickTimeout.current) {
      clearTimeout(clickTimeout.current);
      clickTimeout.current = null;
      setEdges((eds) => eds.filter((e) => e.id !== edge.id));
      addLog(`Deleted edge: ${edge.id}`);
      setSelectedEdge(null);
    } else {
      clickTimeout.current = setTimeout(() => {
        setSelectedEdge(edge.id);
        addLog(`Selected edge: ${edge.id}`);
        clickTimeout.current = null;
      }, 250);
    }
  }, [setEdges]);

  const onDrop = useCallback((ev) => {
    ev.preventDefault();
    const data = ev.dataTransfer.getData("application/reactflow");
    if (!data || !rfInstance) return;
    const nodeData = JSON.parse(data);
    const pos = rfInstance.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
    const base = DEFAULTS[nodeData.kind] ?? {};
    const type = nodeData.kind === "debug" ? "debug" : "device";
    const newNode = {
      id: `${nodeData.kind}-${crypto.randomUUID().slice(0, 6)}`,
      type: type,
      position: pos,
      data: { ...nodeData, ...base },
    };
    setNodes((nds) => nds.concat(newNode));
    addLog(`Added node: ${newNode.id}`);
  }, [rfInstance, setNodes]);

  const onDragOver = useCallback((ev) => {
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
  }, []);

  const onNodeClick = useCallback((_, node) => {
    setSelectedId(node.id);
    addLog(`Selected node: ${node.id}`);
  }, []);
  const onPaneClick = () => setSelectedId(null);

  const onNodeDoubleClick = useCallback((event, node) => {
    event.stopPropagation();
    const name = node?.data?.label || node.id;
    if (!window.confirm(`Delete node "${name}"? This will also remove its connections.`)) {
      addLog(`Deletion cancelled for node: ${node.id}`);
      return;
    }
    setNodes((nds) => nds.filter((n) => n.id !== node.id));
    setEdges((eds) => eds.filter((e) => e.source !== node.id && e.target !== node.id));
    addLog(`Deleted node: ${node.id}`);
    if (selectedId === node.id) setSelectedId(null);
  }, [setNodes, setEdges, selectedId]);

  // === Duplicate / Copy-Paste Support ===
  const lastCopiedRef = useRef(null);
  const duplicateNode = useCallback((sourceId, offset = { x: 40, y: 40 }) => {
    const src = nodes.find((n) => n.id === sourceId);
    if (!src) return;
    const newId = `${(src.data?.kind || 'node')}-${crypto.randomUUID().slice(0, 6)}`;
    const type = src.type;
    const pos = { x: (src.position?.x ?? 0) + offset.x, y: (src.position?.y ?? 0) + offset.y };
    const data = JSON.parse(JSON.stringify(src.data || {}));
    setNodes((nds) => nds.concat({ ...src, id: newId, type, position: pos, data, selected: false }));
    setSelectedId(newId);
    addLog(`Duplicated node: ${src.id} → ${newId}`);
  }, [nodes]);

  useEffect(() => {
    const onKey = (e) => {
      const ctrl = e.ctrlKey || e.metaKey;
      const key = (e.key || '').toLowerCase();
      if (ctrl && key === 'd') {
        e.preventDefault();
        if (selectedId) duplicateNode(selectedId);
      }
      if (ctrl && key === 'c') {
        if (selectedId) {
          const src = nodes.find((n) => n.id === selectedId);
          if (src) {
            lastCopiedRef.current = {
              kind: src.data?.kind,
              type: src.type,
              data: JSON.parse(JSON.stringify(src.data || {})),
              position: src.position,
            };
            addLog(`Copied node: ${selectedId}`);
          }
        }
      }
      if (ctrl && key === 'v') {
        const clip = lastCopiedRef.current;
        if (clip) {
          const base = nodes.find((n) => n.id === selectedId)?.position || clip.position || { x: 80, y: 80 };
          const newId = `${(clip.kind || 'node')}-${crypto.randomUUID().slice(0, 6)}`;
          const pos = { x: (base.x ?? 0) + 40, y: (base.y ?? 0) + 40 };
          const data = JSON.parse(JSON.stringify(clip.data || {}));
          const type = clip.type || (clip.kind === 'debug' ? 'debug' : 'device');
          setNodes((nds) => nds.concat({ id: newId, type, position: pos, data }));
          setSelectedId(newId);
          addLog(`Pasted node: ${newId}`);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedId, nodes, duplicateNode]);

  const styledEdges = edges.map((e) =>
    e.id === selectedEdge
      ? { ...e, style: { stroke: "#2563eb", strokeWidth: 3 } }
      : { ...e, style: { stroke: "#94a3b8", strokeWidth: 1.5 } }
  );

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) || null,
    [nodes, selectedId]
  );

  return (
    <div style={{ display: "flex", height: "100vh", background: "#fafafa" }}>
      <Sidebar />
      <div style={{ flex: 1, position: "relative" }}>
        <ReactFlow
          nodes={nodes}
          edges={styledEdges}
          nodeTypes={nodeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onDrop={onDrop}
          onDragOver={onDragOver}
          onInit={setRfInstance}
          onNodeClick={onNodeClick}
          onPaneClick={onPaneClick}
          onNodeDoubleClick={onNodeDoubleClick}
          onEdgeClick={onEdgeClick}
          deleteKeyCode="Delete"
          fitView
          style={{ width: "100%", height: "100%" }}
        >
          <MiniMap />
          <Controls />
          <Background gap={16} />
        </ReactFlow>
      </div>
      <PropertiesPanel
        node={selectedNode}
        setNodes={setNodes}
        debugLog={debugLog}
        depsForFocus={[nodes, selectedId]}
        duplicateNode={duplicateNode}
      />
    </div>
  );
}
