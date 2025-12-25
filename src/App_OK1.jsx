// App.jsx — React Flow + Sidebar + Properties + Debug Panel

import { useCallback, useState, useMemo, useRef, useEffect } from "react";


import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  Handle,
  Position,
  // updateNodeInternals, 
} from "reactflow";
import "reactflow/dist/style.css";

/* ========================== สีและกลุ่ม ========================== */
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
  if (
    k.startsWith("filter") ||
    k.startsWith("flow") ||
    k.startsWith("pressure")
  )
    return "accessories";
  return "common";
};

const hashStr = (s = "") => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};

const colorFor = (kind, label) => {
  const g = groupOfKind(kind);
  const hue = GROUP_HUES[g] ?? 220;
  const h = hashStr(String(label || kind));
  const s = 70 + (h % 12);
  const lBG = 92 - (h % 10);
  const lBD = 45 + (h % 10);
  return {
    bg: `hsl(${hue} ${s}% ${lBG}%)`,
    border: `hsl(${hue} ${s}% ${lBD}%)`,
  };
};

/* ========================== ขนาดจุดเชื่อม (Handle) ========================== */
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

/* ========================== Node แบบกำหนดเอง ========================== */
function DeviceNode({ data }) {
  const auto = colorFor(data.kind, data.label);
  const bg = auto.bg;
  const border = auto.border;
  const emoji = data.emoji || "🔹";

  return (
    <div
      style={{
        background: bg,
        border: `2px solid ${border}`,
        borderRadius: 16,
        padding: "12px 14px",
        minWidth: 180,
        boxShadow: "0 1px 3px rgba(0,0,0,.08)",
      }}
    >
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        style={makeHandleLeft(border)}
      />
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontSize: 18 }}>{emoji}</div>
        <div>
          <div
            style={{ fontSize: 12, fontWeight: 700, opacity: 0.65 }}
          >{`${data.kind || "NODE"}`.toUpperCase()}</div>
          <div style={{ fontSize: 16, fontWeight: 800 }}>
            {data.label || "Untitled"}
          </div>
        </div>
      </div>
      <Handle
        id="out"
        type="source"
        position={Position.Right}
        style={makeHandleRight(border)}
      />
    </div>
  );
}
const nodeTypes = { device: DeviceNode };

/* ========================== กลุ่ม Node สำหรับ Sidebar ========================== */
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
      { kind: "pipePVC", label: 'PVC Pipe' },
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

// ค่าเริ่มต้นของโหนดเฉพาะชนิด
const DEFAULTS = {
  sprinkler360: { flow_lph: 600, pressure_bar: 1.5, pipe_mm: 25 }, // ตัวอย่าง default
  sprinkler180: { flow_lph: 600, pressure_bar: 1.5, pipe_mm: 25 }, // ตัวอย่าง default
  pipePVC: { pipe_mm: 24, L_m: 1, C: 150 }, // ขนาดเริ่มต้น 20 mm, ความยาว 10 m, ค่าจำเพาะ 150
  pipePE: { pipe_mm: 25, L_m: 1, C: 140 }, // ขนาดเริ่มต้น 20 mm, ความยาว 10 m, ค่าจำเพาะ 150
};


/* ========================== ส่วนหลักของแอป ========================== */
export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [rfInstance, setRfInstance] = useState(null);
  // const [selected, setSelected] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [debugLog, setDebugLog] = useState([]);
  const [selectedEdge, setSelectedEdge] = useState(null);

  const flowWrapperRef = useRef(null);


  const addLog = (msg) =>
    setDebugLog((logs) => [...logs.slice(-49), `[${new Date().toLocaleTimeString()}] ${msg}`]);

  const onConnect = useCallback(
    (p) => {
      setEdges((eds) => addEdge(p, eds));
      addLog(`Connected ${p.source} → ${p.target}`);
    },
    [setEdges]
  );

 
// จัดการการคลิกเส้น
  const clickTimeout = useRef(null);

  const onEdgeClick = useCallback((event, edge) => {
    event.stopPropagation();

    // ถ้ามีการคลิกซ้ำ (double click) ในระยะเวลา 250 ms
    if (clickTimeout.current) {
      clearTimeout(clickTimeout.current);
      clickTimeout.current = null;

      // Double click → ลบ edge
      setEdges((eds) => eds.filter((e) => e.id !== edge.id));
      addLog(`Deleted edge: ${edge.id}`);
      setSelectedEdge(null);
    } else {
      // Single click → เลือก edge
      clickTimeout.current = setTimeout(() => {
        setSelectedEdge(edge.id);
        addLog(`Selected edge: ${edge.id}`);
        clickTimeout.current = null;
      }, 250);
    }
  }, []);


  const onDrop = useCallback((ev) => {
    ev.preventDefault();
    const data = ev.dataTransfer.getData("application/reactflow");
    if (!data || !rfInstance) return;
    const nodeData = JSON.parse(data);
    const pos = rfInstance.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });

    const base = DEFAULTS[nodeData.kind] ?? {};  // << เพิ่มบรรทัดนี้

    const newNode = {
      id: `${nodeData.kind}-${crypto.randomUUID().slice(0, 6)}`,
      type: "device",
      position: pos,
      data: { ...nodeData, ...base },            // << และรวม default
    };

    setNodes((nds) => nds.concat(newNode));
    addLog(`Added node: ${newNode.id}`);
  }, [rfInstance]);


  const onDragOver = useCallback((ev) => {
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
  }, []);

  const onNodeClick = useCallback((_, node) => {
    setSelectedId(node.id);
  }, []);

  // const onPaneClick = () => setSelected(null);
  const onPaneClick = () => setSelectedId(null);

  /* ========================== Sidebar ========================== */
  const Sidebar = () => (
    <div
      style={{
        width: 240,
        borderRight: "1px solid #e5e7eb",
        padding: 10,
        background: "#fff",
        overflowY: "auto",
      }}
    >
      <h3 style={{ marginBottom: 8, fontWeight: 800 }}>Palette</h3>
      {GROUPS.map((g) => (
        <div key={g.key} style={{ marginBottom: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 12, margin: "6px 0" }}>
            <span
              style={{
                display: "inline-block",
                width: 8,
                height: 8,
                background: g.color,
                borderRadius: 999,
                marginRight: 6,
              }}
            />
            {g.title}
          </div>
          <div style={{ display: "grid", gap: 6 }}>
            {g.items.map((it, idx) => {
              const c = colorFor(it.kind, it.label);
              return (
                <div
                  key={`${g.key}-${idx}`}
                  draggable
                  onDragStart={(e) =>
                    e.dataTransfer.setData(
                      "application/reactflow",
                      JSON.stringify(it)
                    )
                  }
                  style={{
                    padding: "8px 10px",
                    border: `2px solid ${c.border}`,
                    borderLeft: `6px solid ${c.border}`,
                    // borderRadius: "0 10px 10px 0",
                    borderRadius: 10,
                    background: c.bg,
                    cursor: "grab",
                    userSelect: "none",
                  }}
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

  /* ========================== Debug / Properties Panel ========================== */
  const DebugPanel = () => (
    <div
      style={{
        width: 300,
        borderLeft: "1px solid #e5e7eb",
        padding: 10,
        background: "#fff",
        overflowY: "auto",
      }}
    >
      <h3 style={{ marginBottom: 8, fontWeight: 800 }}>Debug Panel</h3>
      {debugLog.map((l, i) => (
        <div
          key={i}
          style={{ fontSize: 12, fontFamily: "monospace", opacity: 0.8 }}
        >
          {l}
        </div>
      ))}
    </div>
  );

const PropertiesPanel = () => {
  const node = useMemo(
    () => nodes.find((n) => n.id === selectedId) || null,
    [nodes, selectedId]
  );
  if (!node) return <DebugPanel />;

  const color = colorFor(node.data.kind, node.data.label);

  // แปลงเลข: ป้องกัน NaN และ trigger re-render แน่นอน
  const num = (v, fallback = 0) => {
    const x = typeof v === 'string' ? v.trim() : v;
    const n = x === '' || x === null || x === undefined ? NaN : Number(x);
    return Number.isFinite(n) ? n : fallback;
  };

  const updateData = (field, val) => {
    setNodes((nds) =>
      nds.map((n) =>
        n.id === node.id ? { ...n, data: { ...n.data, [field]: val } } : n
      )
    );
  };

  const handleKeyDown = (e) => {
      // ป้องกัน React Flow ลบ node
      e.stopPropagation();

      // ป้องกัน browser บางตัวที่ blur input เมื่อ backspace
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault(); // ✅ กันไม่ให้ propagate ไปถึง React Flow
        const input = e.target;
        const start = input.selectionStart;
        const end = input.selectionEnd;

        // ลบตัวอักษรตามตำแหน่ง
        if (start === end && start > 0) {
          const val = input.value;
          const newVal = val.slice(0, start - 1) + val.slice(end);
          input.value = newVal;
          input.setSelectionRange(start - 1, start - 1);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
        // ถ้ามีการ select text → ลบทั้งหมด
        else if (start !== end) {
          const val = input.value;
          const newVal = val.slice(0, start) + val.slice(end);
          input.value = newVal;
          input.setSelectionRange(start, start);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }
    };

  const stopKeys = (e) => {
    e.stopPropagation();   // กัน keydown ไม่ให้วิ่งไปถึง React Flow
  };



  return (
    <div
      style={{
        width: 300,
        borderLeft: "1px solid #e5e7eb",
        padding: 12,
        background: "#fff",
        overflowY: "auto",
      }}
    >
      <h3 style={{ fontWeight: 800, marginBottom: 8 }}>Properties</h3>
      <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 10 }}>
        Node ID: {node.id}
      </div>

      {/* Label */}
      <label style={{ fontSize: 12 }}>Label</label>
      <input
        type="text"
        value={node.data.label ?? ""}
        onChange={(e) => updateData("label", e.target.value)}
        
        onPointerDownCapture={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        onFocusCapture={onFocusCaptureField}
        onInput={onInputCaptureField}
        data-fid="common-label"
        ref={bindFieldRef("common-label")}
        
        style={{
          width: "100%",
          padding: 6,
          marginBottom: 10,
          border: `1px solid ${color.border}`,
          borderRadius: 8,
        }}
      />

      {/* Kind (read-only) */}
      <label style={{ fontSize: 12 }}>Kind</label>
      <input
        type="text"
        readOnly
        value={node.data.kind ?? ""}
        style={{
          width: "100%",
          padding: 6,
          marginBottom: 14,
          border: `1px solid ${color.border}`,
          borderRadius: 8,
          background: "#f9fafb",
        }}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onWheel={(e) => e.stopPropagation()}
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

onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onWheel={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onWheel={(e) => e.stopPropagation()}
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

onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onWheel={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onWheel={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onWheel={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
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
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onFocusCapture={onFocusCaptureField}
onInput={onInputCaptureField}
data-fid="pe-L_mm"
ref={bindFieldRef("pe-L_mm")}
            style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />

          <label style={{ fontSize: 12 }}>ค่าจำเพาะ (C)</label>
          <input
            type="number"
            step="any"
            value={node.data.C ?? ""}
            onChange={(e) => updateData("C", num(e.target.value, 140))}
onPointerDownCapture={(e) => e.stopPropagation()}
onKeyDown={(e) => e.stopPropagation()}
onFocusCapture={onFocusCaptureField}
onInput={onInputCaptureField}
data-fid="pvc-C"
ref={bindFieldRef("pvc-C")}
            style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
          />
        </>
      )}

      <pre
        style={{
          fontSize: 12,
          background: "#f1f5f9",
          padding: 8,
          borderRadius: 6,
          overflowX: "auto",
        }}
      >
        {JSON.stringify(node.data, null, 2)}
      </pre>
    </div>
  );
};


// สร้าง edges พร้อมปรับ style เมื่อถูกเลือก
const styledEdges = edges.map((e) =>
  e.id === selectedEdge
    ? { ...e, style: { stroke: "#2563eb", strokeWidth: 3 } } // ✅ edge ที่เลือก
    : { ...e, style: { stroke: "#94a3b8", strokeWidth: 1.5 } } // edge ปกติ
);


// --- Focus manager: จำ element รายช่อง + caret และคืนเฉพาะช่องนั้นหลัง re-render
const [focusedFID, setFocusedFID] = useState(null);
const caretRef = useRef({ fid: null, start: null, end: null });

// เก็บ map: fid -> element (DOM)
const fieldRefs = useRef(new Map());
const bindFieldRef = useCallback((fid) => (el) => {
  if (el) fieldRefs.current.set(fid, el);
  else fieldRefs.current.delete(fid);
}, []);

// เมื่อช่องใดได้โฟกัส ให้จำ fid และ caret
const onFocusCaptureField = useCallback((e) => {
  const fid = e.target.dataset.fid || null;
  setFocusedFID(fid);
  try {
    caretRef.current = {
      fid,
      start: e.target.selectionStart ?? null,
      end:   e.target.selectionEnd   ?? null,
    };
  } catch {}
}, []);

// เมื่อมีการพิมพ์ อัปเดต caret ต่อเนื่อง (จะได้คืนตำแหน่งได้ถูก)
const onInputCaptureField = useCallback((e) => {
  const fid = e.target.dataset.fid || null;
  try {
    caretRef.current = {
      fid,
      start: e.target.selectionStart ?? null,
      end:   e.target.selectionEnd   ?? null,
    };
  } catch {}
}, []);

// คืนโฟกัส “เฉพาะ” ช่องเดิม หากโฟกัสหลุดจริง ๆ หลัง nodes/selectedId เปลี่ยน
useEffect(() => {
  const fid = caretRef.current?.fid || focusedFID;
  if (!fid) return;

  const el = fieldRefs.current.get(fid);
  if (!el) return;

  // ถ้าเดิมก็โฟกัสอยู่แล้ว ไม่ต้องทำอะไร
  if (document.activeElement === el) return;

  // โฟกัสกลับในเฟรมถัดไป (หลัง DOM commit)
  requestAnimationFrame(() => {
    if (!el.isConnected) return;
    el.focus({ preventScroll: true });
    if (
      typeof el.setSelectionRange === "function" &&
      caretRef.current?.fid === fid &&
      Number.isInteger(caretRef.current.start) &&
      Number.isInteger(caretRef.current.end)
    ) {
      try { el.setSelectionRange(caretRef.current.start, caretRef.current.end); } catch {}
    }
  });
}, [nodes, selectedId]);



  /* ========================== Render ทั้งหมด ========================== */
  return (
    <div style={{ display: "flex", height: "100vh", background: "#fafafa" }}>
      <Sidebar />
      <div style={{ flex: 1, position: "relative" }}>
        <ReactFlow
          nodes={nodes}
          // edges={edges}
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
          onEdgeClick={onEdgeClick}   // ลบเส้นเชื่อมระหว่างโหนด
          // ref={flowWrapperRef} 
          // deleteKeyCode={null}          // ✅ ปิด delete/backspace ทั้งหมด
          // multiSelectionKeyCode={null}  // ✅ ปิด ctrl/shift select
          deleteKeyCode="Delete"   // ['Backspace','Delete'] ✅ ปิด Backspace, เหลือเฉพาะปุ่ม Delete
          fitView
          style={{ width: "100%", height: "100%" }}
        >
          <MiniMap />
          <Controls />
          <Background gap={16} />
        </ReactFlow>
      </div>
      <PropertiesPanel />
    </div>
  );
}
