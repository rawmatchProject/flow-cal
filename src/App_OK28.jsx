// App.jsx — Refactored: focus kept on current input in PropertiesPanel
// - Extracted a reusable focus keeper hook (useFocusKeeper)
// - Centralized event stoppers to prevent React Flow from stealing focus
// - Tidied constants/utilities; removed unused code; fixed duplicate data-fid

// import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";

import ReactFlow, {
  Background,
  Controls,
  MiniMap,
  addEdge,
  useEdgesState,
  useNodesState,
  Handle,
  Position,
  applyEdgeChanges,   // ⬅️ ใช้คำนวณชุด edges ใหม่
} from "reactflow";
import "reactflow/dist/style.css";
// import { useReactFlow, ReactFlowProvider } from "reactflow";
import { ReactFlowProvider } from "reactflow";
import PipeLossChart from "./PipeLossChart";


/**************************** Utilities & Constants ***************************/
class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { err: null, info: null };
  }
  componentDidCatch(err, info) {
    console.error("[ErrorBoundary] crash:", err, info);
    this.setState({ err, info });
  }
  render() {
    if (this.state.err) {
      return (
        <div style={{ padding: 16, fontFamily: "monospace" }}>
          <h2 style={{ margin: 0, color: "#b91c1c" }}>App crashed (runtime)</h2>
          <p style={{ marginTop: 8 }}>
            ดู error ด้านล่าง แล้วส่งบรรทัดแรก ๆ มาได้เลย
          </p>
          <pre style={{ whiteSpace: "pre-wrap" }}>
            {String(this.state.err?.stack || this.state.err)}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

// จำกัดจำนวนคอนเน็กเตอร์สูงสุดต่อขอบ
const MAX_CONNECTORS_PER_SIDE = 10;


const GROUP_HUES = {
  common: 220,
  sprinklers: 200,
  pipes: 140,
  fittings: 270,
  Equipments: 30,
  accessories: 50,
  dummy: 310,                // ✅ ใหม่: สีสำหรับกลุ่ม Dummy (โทนชมพู-ม่วง)
  tools: 20,          // ⭐ เพิ่มกลุ่ม Tools
};

const groupOfKind = (kind = "") => {
  const k = kind.toLowerCase();
  if (k.startsWith("inject") || k.startsWith("debug")) return "common";
  if (k.startsWith("sprinkler")) return "sprinklers";
  if (k.startsWith("pipe")) return "pipes";
  // if (k.startsWith("elbow") || k.startsWith("reducer")) return "fittings";
  // if (k.startsWith("elbow") || k.startsWith("tee") || k.startsWith("reducer")) return "fittings";
  if (k.startsWith("elbow")) return "Equipments";
  if (k === "four-way" || k.startsWith("four")) return "Equipments";
  if (k === "reducing" || k.startsWith("reducing")) return "Equipments";
  if (k === "tee" || k.startsWith("tee")) return "Equipments";
  if (k.startsWith("valve") || k.startsWith("check")) return "Equipments";
  if (k.startsWith("filter") || k.startsWith("flow") || k.startsWith("pressure"))
    return "accessories";
  // if (k === "hl" || k.startsWith("dummy")) return "dummy";  // ✅ ใหม่: จัด H0 เข้า Dummy
  if (k === "hl" || k.startsWith("dummy") || k === "waterpump") return "dummy";
  if (k === "gauge") return "tools";   // ⭐ ใหม่
  return "common";
};



const hashStr = (s = "") => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};

/************** Minor-loss (Elbow) helpers **************/
const G_STD = 9.80665;

const ELBOW_K_TABLE = {
  PVC: {
    90: { "วงแคบ": 1.5, "วงกว้าง": 0.35 }, // short radius ≈ 1.5, long radius ≈ 0.35
    45: { "วงแคบ": 0.6, "วงกว้าง": 0.20 },
  },
  PE: {
    90: { "วงแคบ": 1.7, "วงกว้าง": 0.40 },
    45: { "วงแคบ": 0.7, "วงกว้าง": 0.25 },
  },
};

// — ค่า C นิยมตามวัสดุ —
const PIPE_C_DEFAULTS = {
  PVC: 150,
  PE:  140,
};


function elbowK(material = "PVC", angle = 90, curve = "วงแคบ") {
  const mat = (material || "PVC").toUpperCase();
  const ang = Number(angle) === 45 ? 45 : 90;
  const cv  = (curve === "วงกว้าง") ? "วงกว้าง" : "วงแคบ";
  return ELBOW_K_TABLE[mat]?.[ang]?.[cv] ?? 1.0; // fallback
}

function areaFromPipeMM(mm) {
  const Dm = Number(mm) / 1000; // mm -> m
  return Math.PI * (Dm * Dm) / 4;
}

function velocityFromFlowLphAndD(flow_lph, pipe_mm) {
  const Qm3s = Number(flow_lph) / 3600 / 1000; // L/h -> m³/s
  const A = areaFromPipeMM(pipe_mm);
  if (!Number.isFinite(Qm3s) || !Number.isFinite(A) || A <= 0) return NaN;
  return Qm3s / A; // m/s
}

function minorHeadLossElbow(flow_lph, pipe_mm, material, angle, curve) {
  const V = velocityFromFlowLphAndD(flow_lph, pipe_mm);
  const K = elbowK(material, angle, curve);
  if (!Number.isFinite(V)) return { K, V: NaN, h_minor: NaN };
  const h = K * (V * V) / (2 * G_STD);
  return { K, V, h_minor: h };
}

// === Generic minor head loss by Bernoulli: h_minor = K * V^2 / (2g)
function minorHeadLossGeneric({ flow_lph, pipe_mm, K }) {
  const g = 9.80665;
  const V = velocityFromFlowLphAndD(flow_lph, pipe_mm); // มีใช้อยู่แล้วในโค้ด elbow
  if (!Number.isFinite(V) || !Number.isFinite(K)) {
    return { K: NaN, V: NaN, h_minor: NaN };
  }
  const h_minor = K * (V * V) / (2 * g);
  return { K, V, h_minor };
}

function velocityFromFlow(flow_lph, pipe_mm) {
  const Q = Number(flow_lph) / 3600 / 1000;  // L/h → m³/s
  const D = Number(pipe_mm) / 1000;          // mm → m
  const A = Math.PI * D * D / 4;
  return A > 0 ? Q / A : NaN;
}

function hMinor(K, v) {
  const g = 9.80665;
  return Number.isFinite(K) && Number.isFinite(v) ? K * v * v / (2 * g) : NaN;
}

function defaultCForMaterial(material) {
  const m = String(material || 'PVC').toUpperCase();
  return PIPE_C_DEFAULTS[m] ?? 150;
}

function nextAutoKForElbow(material, angle, curve) {
  return elbowK(material, angle, curve);   // ใช้ตาราง ELBOW_K_TABLE เดิม
}



// เดิม
// const colorFor = (kind, label) => {
//   const hue = GROUP_HUES[groupOfKind(kind)] ?? 220;
//   ...
//   return { bg, border };
// };

// ใหม่: รองรับ groupOverride
const colorFor = (kind, label, groupOverride) => {
  const groupKey = (groupOverride || groupOfKind(kind) || 'common').toLowerCase();
  const hue = GROUP_HUES[groupKey] ?? 220;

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
  sprinkler360: { flow_lph: 600, pressure_bar: 1.5, H_major:0, H_minor:(1.5*10.197), pipe_mm: 25, H0: 0, delta_Hsp: 0 },
  // sprinkler180: { flow_lph: 600, pressure_bar: 1.5, pipe_mm: 25, H0: 0, delta_Hsp: 0 },
  // ⬇⬇ เพิ่ม z: 0
   // ✅ NEW: DummyQ (ท่อปลายเปิด) — ต้องการแรงดัน 0 bar และมีแต่ Q
  dummyQ: { flow_lph: 600, pressure_bar: 0 },
  pipePVC: { pipe_mm: 24, L_m: 1, C: 150, pressure_bar: 1.5, F_i: 0, H_major: 0, delta_Hsp: 0, z: 0 },
  pipePE: { pipe_mm: 25, L_m: 1, C: 140, h_pump:0},
elbow: { material: "PVC", angle: 90, curve: "วงแคบ", pipe_mm: 24, H_minor:0, C: 150, K: 0.35, delta_Hsp: 0, z: 0 },
TeeBranch: { material: "PVC", pipe_mm: 32, H_minor:0, C: 150, K: 1.5, delta_Hsp: 0, z: 0 },
TeeFlow: { material: "PVC", pipe_mm: 32, H_minor:0, C: 150, K: 0.6, delta_Hsp: 0, z: 0 },
"Four-Way": { material: "PVC", pipe_mm: 32, H_minor:0, C: 150, K: 1.5, delta_Hsp: 0, z: 0 },

  

  inject: { topic: "/buu/iot/test", payload: "hello" },
  HL: { diff_rate: 10, H0: 0, Hsp: 0, H_major: 0 , THD:0 },
  WaterPump: { h_pump: 40, p_pump: (40/10.197), flow_qph: 6000, z: 0, hp: 2 },
    // ⭐ ใหม่: Gauge node
  gauge: {
    kind: "gauge",
    label: "Gauge",
    h_pump: 0,   // m.wc
    p_pump: 0,       // bar
  },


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
      // { kind: "sprinkler180", label: "Sprinkler 180°" },
      { kind: "sprinklerMicro", label: "Micro Sprinkler" },
 
    ],
  },
  {
    key: "pipes",
    title: "Pipes",
    color: "#22c55e",
    items: [
      { kind: "pipePVC", label: "PVC Pipe" },

    ],
  },
  {
    key: "Equipments",
    title: "Equipments",
    color: "#fb923c",
    items: [
      { kind: "TeeBranch", label: "ข้อต่อสามทางไหลแยก" },
      { kind: "TeeFlow", label: "ข้อต่อสามทางไหลตรง" },
      { kind: "elbow", label: "ข้อต่อโค้ง" },
      { kind: "Four-Way", label: "ข้อต่อสี่ทาง" },
      { kind: "valve", label: "วาล์ว" },
      
    ],
  },
  {
    key: "dummy",
    title: "Dummy",
    color: "#a855f7",                // ✅ สีจุดนำหน้ากลุ่ม (ต่างจากกลุ่มอื่นชัดเจน)
    items: [
      { kind: "HL", label: "Head Load" },   // ✅ ไอเท็มใหม่ ลากวางได้
      { kind: "WaterPump", label: "มอเตอร์ปั๊มน้ำ" },
      { kind: "dummyQ", label: "DummyQ (ท่อปลายเปิด)" },   // ✅ NEW
    ],
  },
  // ⭐ กลุ่มใหม่ Tools
  {
    key: "tools",
    title: "Tools",
    color: "#0ea5e9",
    items: [
      { kind: "gauge", label: "Gauge" },
    ],
  },

];

const stopAll = (e) => e.stopPropagation();
const num = (v, fallback = 0) => {
  const x = typeof v === "string" ? v.trim() : v;
  const n = x === "" || x === null || x === undefined ? NaN : Number(x);
  return Number.isFinite(n) ? n : fallback;
};

// ===== Default C/K for valve types =====
const VALVE_DEFAULTS = {
  ball_valve:              { C: 150, K: 0.10 }, // บอลวาล์ว (เปิดสุด)
  butterfly_valve:         { C: 150, K: 0.30 }, // บัตเตอร์ฟลาย (เปิดใช้งานทั่วไป)
  gate_valve:              { C: 150, K: 0.15 }, // เกตวาล์ว (เปิดสุด)
  globe_valve:             { C: 150, K: 6.00 }, // โกลบวาล์ว (สูญเสียมาก)
  check_valve:             { C: 150, K: 2.00 }, // เช็ควาล์ว (แบบสวิง ทั่วไป)
  presure_reducing_valve:  { C: 150, K: 3.00 }, // วาล์วลดความดัน (ค่าโดยประมาณ)
};
// const VALVE_DEFAULTS = {
//   ball_valve:             { C: 150, K: 0.10 },
//   butterfly_valve:        { C: 150, K: 0.30 },
//   gate_valve:             { C: 150, K: 0.15 },
//   globe_valve:            { C: 150, K: 6.00 },
//   check_valve:            { C: 150, K: 2.00 },
//   presure_reducing_valve: { C: 150, K: 3.00 },
// };

const getValveDefaults = (t) => VALVE_DEFAULTS[t] || VALVE_DEFAULTS.ball_valve;


const GAUGE_DEFAULT = {
  kind: "gauge",
  label: "Gauge",
  h_pump: 0,   // m.wc
  p_pump: 0,   // bar
  
};

/******************************* Custom Nodes *********************************/
function DeviceNode({ id, data, selected }) {
  // ใช้โทนสีจาก Palette Group (รวม override สำหรับ Dummy)
  const { bg, border } = colorFor(data.kind, data.label, data.__paletteGroup);
  const emoji = data.emoji || "🔹";

  const kind = String(data.kind || "");
  const isPipePVC = data.kind === "pipePVC";
  // const L_m = Number.isFinite(+data?.L_m) ? +data.L_m : NaN;
// ความยาวท่อ (m) เอามาจาก data.L_m หรือ _calc.L_m
const L_m = Number.isFinite(+data?.L_m)
  ? +data.L_m
  : Number.isFinite(+data?._calc?.L_m)
  ? +data._calc.L_m
  : NaN;


  const isSprinkler = kind.toLowerCase().startsWith("sprinkler");

  const isHL = String(data.kind || "").toLowerCase() === "hl";
  const delta_HL_hl = Number.isFinite(+data?.H_minor) ? +data.H_minor : NaN;  
  const delta_Hsp_hl = Number.isFinite(+data?.Hsp) ? +data.Hsp : NaN;
  const THD = delta_HL_hl+delta_Hsp_hl;

  const isElbow = String(data.kind||"").toLowerCase()==="elbow";
  const Q_elbow = Number.isFinite(+data?._calc?.flow_lph) ? +data._calc.flow_lph : (Number.isFinite(+data?.flow_lph) ? +data.flow_lph : NaN);
  const C_elbow = Number.isFinite(+data?.C) ? +data.C : NaN;
  const K_elbow = Number.isFinite(+data?._calc?.K_elbow) ? +data._calc.K_elbow : (Number.isFinite(+data?.K) ? +data.K : NaN);
  const V_elbow = Number.isFinite(+data?._calc?.V_elbow) ? +data._calc.V_elbow : NaN;
  const Hm_elbow= Number.isFinite(+data?._calc?.H_minor_elbow) ? +data._calc.H_minor_elbow : NaN;


  // const isTeeFlow = String(data.kind || "").toLowerCase() === "teeflow";
  const isTeeFlow = String(data?.kind || "").toLowerCase() === "teeflow";
  const C_teeflow = Number.isFinite(+data?.C) ? +data.C : NaN;
  const K_teeflow = Number.isFinite(+data?._calc?.K_teeflow) ? +data._calc.K_teeflow : NaN;
  const V_teeflow = Number.isFinite(+data?._calc?.V_teeflow) ? +data._calc.V_teeflow : NaN;
  const HminorTee = Number.isFinite(+data?._calc?.H_minor_teeflow) ? +data._calc.H_minor_teeflow : NaN;

  // ก่อน JSX: เตรียมค่าที่จะโชว์ (fallback pattern แบบเดียวกับ TeeFlow)
  const isTeeBranch = String(data?.kind || "").toLowerCase() === "teebranch";
  const Qb_show  = Number.isFinite(+data?._calc?.flow_lph)
    ? +data._calc.flow_lph
    : (Number.isFinite(+data?.flow_lph) ? +data.flow_lph : NaN);

  const Cb_show = Number.isFinite(+data?.C) ? +data.C : NaN;

  const Kb_show  = Number.isFinite(+data?._calc?.K_teebranch)
    ? +data._calc.K_teebranch
    : (Number.isFinite(+data?.K) ? +data.K : NaN);

  const Vb_show  = Number.isFinite(+data?._calc?.V_teebranch) ? +data._calc.V_teebranch : NaN;
  const Hmb_show = Number.isFinite(+data?._calc?.H_minor_teebranch) ? +data._calc.H_minor_teebranch : NaN;

  // - const isFourWay = kind === "four-way";
  const isFourWay = String(data?.kind || "").toLowerCase() === "four-way";
  // ค่าที่จะโชว์บน badge (อ่านจาก _calc ถ้ามี)
  const Qfw_show  = Number.isFinite(+data?._calc?.flow_lph)        ? +data._calc.flow_lph        : (Number.isFinite(+data?.flow_lph) ? +data.flow_lph : NaN);
  const Kfw_show  = Number.isFinite(+data?._calc?.K_fourway)       ? +data._calc.K_fourway       : (Number.isFinite(+data?.K) ? +data.K : NaN);
  const Vfw_show  = Number.isFinite(+data?._calc?.V_fourway)       ? +data._calc.V_fourway       : NaN;
  const Hmfw_show = Number.isFinite(+data?._calc?.H_minor_fourway) ? +data._calc.H_minor_fourway : NaN;
  const kindLc = String(data?.kind || "").normalize('NFC').trim().toLowerCase();
  const isValve = kindLc === "valve";
  // ค่าที่จะแสดงบน badge ของ valve
  const Qv_show  = Number.isFinite(+data?._calc?.flow_lph)       ? +data._calc.flow_lph       : (Number.isFinite(+data?.flow_lph) ? +data.flow_lph : NaN);
  const Kv_show  = Number.isFinite(+data?._calc?.K_valve)        ? +data._calc.K_valve        : (Number.isFinite(+data?.K) ? +data.K : NaN);
  const Vv_show  = Number.isFinite(+data?._calc?.V_valve)        ? +data._calc.V_valve        : NaN;
  const Hmv_show = Number.isFinite(+data?._calc?.H_minor_valve)  ? +data._calc.H_minor_valve  : NaN;
 

  // ====== NEW: ตรวจโหมด dummy / ปิด connectors ======
  const isDummy = !!data?.__dummy;
  // หาก makeDummyNode ตั้ง __noConnectors ไว้ ให้ใช้ร่วมกันด้วย
  const noConnectors = isDummy || !!data?.__noConnectors;

  // defaults (สำหรับ sprinkler)
  const defaults = (typeof DEFAULTS !== "undefined" && DEFAULTS[data.kind]) ? DEFAULTS[data.kind] : {};
  const flow_lph = Number.isFinite(+data.flow_lph) ? +data.flow_lph : Number(defaults.flow_lph ?? NaN);
  const pressure_bar = Number.isFinite(+data.pressure_bar) ? +data.pressure_bar : Number(defaults.pressure_bar ?? NaN);
  const pipe_mm = Number.isFinite(+data.pipe_mm) ? +data.pipe_mm : Number(defaults.pipe_mm ?? NaN);
  const flow_lpm = Number.isFinite(flow_lph) ? flow_lph / 60 : NaN;
  const v_ms = Number.isFinite(+data?._calc?.v_ms) ? +data._calc.v_ms : NaN;
  // const hf_m = Number.isFinite(+data?._calc?.hf_m) ? +data._calc.hf_m : NaN;
    // head loss ของท่อจาก _calc
  const hf_m = Number.isFinite(+data?._calc?.hf_m) ? +data._calc.hf_m : NaN;
  

  // HL อ่านค่า delta_Hsp / H0 / Hsp
  const delta_Hsp = Number.isFinite(+data?.delta_Hsp) ? +data.delta_Hsp : NaN;
  const H0val = Number.isFinite(+data?.H0)  ? +data.H0  : NaN;
  const Hsp   = Number.isFinite(+data?.Hsp) ? +data.Hsp : NaN;

  // ====== UPDATED: connectors และสิทธิ์ในการเพิ่ม/ลบ ======
  const rawConnectors = isPipePVC && Array.isArray(data.connectors) ? data.connectors : [];
  const connectors = noConnectors ? [] : rawConnectors;
  const canAdd = isPipePVC && !noConnectors && typeof data.onAddConnectorTopBottom === "function";
  const canRemove = isPipePVC && !noConnectors && typeof data.onRemoveConnectorTopBottom === "function";

  const topCount    = connectors.filter(c => c.pos === "top").length;
  const bottomCount = connectors.filter(c => c.pos === "bottom").length;


    const isGauge = kindLc === "gauge";
    const isDummyQ = kindLc === "dummyq";    
    const gaugeH = Number.isFinite(+data?.h_pump) ? +data?.h_pump : NaN;         // m.wc
    const gaugeP = Number.isFinite(+data?.p_pump) ? +data?.p_pump : NaN; // bar


  const isWaterPump = String(data.kind || "").toLowerCase() === "waterpump";
  const WP_flow = Number.isFinite(+data?.flow_qph) ? +data?.flow_qph : NaN;   // Q (L/h)
  const WP_head = Number.isFinite(+data?.h_pump) ? +data?.h_pump : NaN; // Head (m)
  const WP_pressure = Number.isFinite(+data?.p_pump)? + data?.p_pump : NaN;
  const WP_hp   = Number.isFinite(+data?.hp) ? +data?.hp : NaN;               // HP (kW or hp)



  
  // สไตล์สี่เหลี่ยมของ handle บน/ล่าง
  const squareHandleStyle = {
    width: 12, height: 12,
    borderRadius: 3,
    background: "#fff",
    border: `2px solid ${border}`,
  };

  return (
    <div
      style={{
        position: "relative",
        background: bg,
        border: `${selected ? 3 : 2}px solid ${border}`,
        borderRadius: 16,
        padding: "12px 14px",
        minWidth: 220,
        boxShadow: selected
          ? "0 0 0 3px rgba(37, 99, 235, 0.25)"
          : "0 1px 3px rgba(0,0,0,.08)",
      }}
    >

    {/* ========= Handles ========= */}
    {isTeeFlow ? (
    // TeeFlow: input ซ้าย, output ขวา, connector-1 ด้านบน
    <>
        {/* Input (ซ้าย) */}
        <Handle
        id="in"
        type="target"
        position={Position.Left}
        style={makeHandleLeft(border)}
        />
        {/* Output (ขวา) */}
        <Handle
        id="out"
        type="source"
        position={Position.Right}
        style={makeHandleRight(border)}
        />
        {/* Connector ด้านบน */}
        <Handle
        id="conn-1"
        type="source"
        position={Position.Top}
        style={{
            left: "50%",
            top: -8,
            transform: "translateX(-50%)",
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#fff",
            border: `2px solid ${border}`,
            zIndex: 2,
        }}
        />
    </>
    ) : isTeeBranch ? (
    // TeeBranch: input ซ้าย, **ไม่มี** output ขวา, connectors บน/ล่าง
    <>
        <Handle
        id="in"
        type="target"
        position={Position.Left}
        style={makeHandleLeft(border)}
        />
        {/* connector บน */}
        <Handle
        id="conn_top"
        type="source"
        position={Position.Top}
        style={{
            left: "50%",
            top: -8,
            transform: "translateX(-50%)",
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#fff",
            border: `2px solid ${border}`,
            zIndex: 2,
        }}
        />
        {/* connector ล่าง */}
        <Handle
        id="conn_bottom"
        type="source"
        position={Position.Bottom}
        style={{
            left: "50%",
            bottom: -8,
            transform: "translateX(-50%)",
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#fff",
            border: `2px solid ${border}`,
            zIndex: 2,
        }}
        />
    </>
    ) : isFourWay ? (
    // Four-Way: คง input/output เดิม + เพิ่ม connectors บน/ล่าง
    <>
        {/* Input (ซ้าย) */}
        <Handle
        id="in"
        type="target"
        position={Position.Left}
        style={makeHandleLeft(border)}
        />
        {/* Output (ขวา) */}
        <Handle
        id="out"
        type="source"
        position={Position.Right}
        style={makeHandleRight(border)}
        />
        {/* connector บน */}
        <Handle
        id="conn_top"
        type="source"
        position={Position.Top}
        style={{
            left: "50%",
            top: -8,
            transform: "translateX(-50%)",
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#fff",
            border: `2px solid ${border}`,
            zIndex: 2,
        }}
        />
        {/* connector ล่าง */}
        <Handle
        id="conn_bottom"
        type="source"
        position={Position.Bottom}
        style={{
            left: "50%",
            bottom: -8,
            transform: "translateX(-50%)",
            width: 12,
            height: 12,
            borderRadius: "50%",
            background: "#fff",
            border: `2px solid ${border}`,
            zIndex: 2,
        }}
        />
    </>
    ) : (
    // โหนดอื่น ๆ (ดีฟอลต์)
    <>
        <Handle
        id="in"
        type="target"
        position={Position.Left}
        style={makeHandleLeft(border)}
        />
        {/* {!isHL && ( */}
{!isHL && !isGauge && !isDummyQ && (  
  <Handle
    id="out"
    type="source"
    position={Position.Right}
    style={makeHandleRight(border)}
  />
)}

    </>
    )}



      {/* ========= ส่วนหัวการ์ด ========= */}
      <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
        <div style={{ fontSize: 18 }}>{emoji}</div>
        <div>
          <div
            style={{
              fontSize: 12,
              fontWeight: 700,
              opacity: 0.65,
            }}
          >
            {(data.kind || "NODE").toUpperCase()}
          </div>
          <div
            style={{
              fontSize: 16,
              fontWeight: selected ? 900 : 800,
              cursor: isPipePVC ? "pointer" : "default",
              textDecoration:
                isPipePVC && data.__showPipeChart ? "underline" : "none",
            }}
            onClick={
              isPipePVC && typeof data.onPipeLabelClick === "function"
                ? (e) => {
                    // ไม่ block selection ของ React Flow
                    data.onPipeLabelClick(id);
                  }
                : undefined
            }
          >
            {data.label || "Untitled"}
          </div>
        </div>
      </div>


      {/* ========= Badges ========= */}

      {/* Sprinkler */}
      {isSprinkler && (
        <div
          style={{
            marginTop: 8,
            display: "flex",
            gap: 6,
            flexWrap: "wrap",
          }}
        >
          {Number.isFinite(flow_lph) && (
            <Badge label="Q" value={flow_lph} unit="L/h" />
          )}
          {Number.isFinite(pressure_bar) && (
            <Badge label="P" value={pressure_bar.toFixed(2)} unit="bar" />
          )}
        </div>
      )}


{/* DummyQ badge (Q only) */}
{kindLc === "dummyq" && (
  <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
    {Number.isFinite(flow_lph) && <Badge label="Q" value={flow_lph} unit="L/h" />}
  </div>
)}

      {/* pipePVC */}
      {isPipePVC && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {/* แถวที่ 1: Q, v, h_mj (Hazen×Christiansen), hB (Bernoulli), h_total */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(flow_lph) && (
              <Badge label="Q" value={flow_lph.toFixed(0)} unit="L/h" />
            )}
            {Number.isFinite(v_ms) && (
              <Badge label="v" value={v_ms.toFixed(2)} unit="m/s" title="Velocity" />
            )}
            {/* {Number.isFinite(hf_m) && (
              <Badge label="hf" value={(100*hf_m/L_m).toFixed(2)} unit="m/100m" title="Velocity" />
            )} */}
            {Number.isFinite(hf_m) && Number.isFinite(L_m) && L_m > 0 && (
              <Badge
                label="hf"
                value={(100 * hf_m / L_m).toFixed(3)}
                unit="m/100m"
                title="Head loss per 100 m"
              />
            )}

          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {Number.isFinite(data?.H_hazen) && (
                <Badge
                  label="h_mj"
                  value={data.H_hazen.toFixed(2)}
                  unit="m.wc"
                  title="Head loss (Hazen–Williams × Christiansen)"
                />
              )}
              {/* ✅ Bernoulli (hB) — ใช้ data.H_minor ถ้ามี, ไม่งั้น fallback _calc.h_bernoulli */}
              {Number.isFinite(data?.H_minor ?? data?._calc?.h_bernoulli) && (
                <Badge
                  label="hB"
                  value={(data.H_minor ?? data._calc.h_bernoulli).toFixed(2)}
                  unit="m.wc"
                  title="Bernoulli minor loss at upper connector"
                />
              )}
              {/* h_total = H_hazen + hB (คำนวณแสดงผลเท่านั้น) */}
              {Number.isFinite(
                (data?.H_hazen ?? NaN) + (data?.H_minor ?? data?._calc?.h_bernoulli ?? 0)
              ) && (
                <Badge
                  label="h_total"
                  value={(
                    (data?.H_hazen ?? 0) + (data?.H_minor ?? data?._calc?.h_bernoulli ?? 0)
                  ).toFixed(2)}
                  unit="m.wc"
                  title="H_total = h_mj + hB"
                />
              )}
          </div>
          {/* แถวที่ 2: ΔHsp, ΔP */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(delta_Hsp) && (
              <Badge label="ΔHsp" value={delta_Hsp.toFixed(2)} unit="m.wc" title="Setpoint head delta (cumulative)" />
            )}

          </div>

          {/* แถวที่ 3: พารามิเตอร์ท่อ */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(pipe_mm) && (
              <Badge label="D" value={pipe_mm.toFixed(0)} unit="mm" />
            )}
            {Number.isFinite(data?.L_m) && (
              <Badge label="L" value={data.L_m.toFixed(1)} unit="m" />
            )}
            {Number.isFinite(data?.C) && (
              <Badge label="C" value={data.C.toFixed(0)} />
            )}
            {/* แสดง F (Christiansen) เพื่อดีบัก/ตรวจสอบกราฟหลายเอาต์พุต */}
            {Number.isFinite(data?.F_i) && (
              <Badge label="F" value={data.F_i.toFixed(2)} title="Christiansen factor" />
            )}
          </div>
        </div>
        
      )}

      {/* ⭐ แสดงกราฟเฉพาะเมื่อ pipePVC ถูกสั่งให้โชว์จากการคลิกชื่อโหนด */}
      {isPipePVC && data?.__showPipeChart && data?._calc && (
        <div
          style={{
            marginTop: 8,
            borderTop: "1px solid #eee",
            paddingTop: 6,
          }}
        >
          <PipeLossChart calc={data._calc} />
        </div>
      )}

      {/* HL */}
      {isHL && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(H0val) && <Badge label="H0" value={H0val.toFixed(2)} unit="m.wc" /> }
            {Number.isFinite(Hsp) &&  <Badge label="Hsp" value={Hsp.toFixed(2)} unit="m.wc" /> }
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(H0val) && <Badge label="P0" value={(H0val/10.197).toFixed(2)} unit="bar" /> }
            {Number.isFinite(Hsp) &&  <Badge label="Psp" value={(Hsp/10.197).toFixed(2)} unit="bar" /> }
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(THD) && <Badge label="THD" value={THD.toFixed(2)} unit="m.wc" /> }
            {/* {Number.isFinite(Hsp) &&  <Badge label="Psp" value={(Hsp/10.197).toFixed(3)} unit="bar" /> } */}
          </div>
        </div>
      )}

      {/* Elbow */}
      {isElbow && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Q_elbow)     && <Badge label="Q"     value={Q_elbow.toFixed(0)} unit="L/h" />}
            {Number.isFinite(V_elbow)     && <Badge label="v"     value={V_elbow.toFixed(3)} unit="m/s" />}
  
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Hm_elbow)    && <Badge label="hB"  value={Hm_elbow.toFixed(3)} unit="m.wc" />}
            {Number.isFinite(delta_Hsp) && (
              <Badge label="ΔHsp" value={delta_Hsp.toFixed(3)} unit="m.wc" title="Setpoint head delta" />
            )}
            {/* {Number.isFinite(pressure_bar) && (
              <Badge label="ΔP" value={pressure_bar.toFixed(3)} unit="bar" />
            )} */}
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(data?.pipe_mm) && <Badge label="D"   value={(+data.pipe_mm).toFixed(0)} unit="mm" />}
            {Number.isFinite(C_elbow)     && <Badge label="C"     value={C_elbow.toFixed(2)} />}
            {Number.isFinite(K_elbow)     && <Badge label="K"     value={K_elbow.toFixed(2)} />}

          </div>
        </div>
      )}

      {/* TeeFlow */}
      {isTeeFlow && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(data?._calc?.flow_lph) && (<Badge label="Q" value={(+data._calc.flow_lph).toFixed(0)} unit="L/h" />)}
            {Number.isFinite(V_teeflow) && (<Badge label="v" value={V_teeflow.toFixed(3)} unit="m/s" />)}

          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(HminorTee) && (<Badge label="hB" value={HminorTee.toFixed(3)} unit="m" title="Tee (flow-thru) minor head loss" />)}
            {Number.isFinite(delta_Hsp) && (
              <Badge label="ΔHsp" value={delta_Hsp.toFixed(3)} unit="m.wc" title="Setpoint head delta" />
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(data?.pipe_mm) && (<Badge label="D" value={(+data.pipe_mm).toFixed(0)} unit="mm" />)}
             {Number.isFinite(C_teeflow)     && <Badge label="C"     value={C_teeflow.toFixed(2)} />}
            {Number.isFinite(K_teeflow) && (<Badge label="K" value={K_teeflow.toFixed(2)} />)}

          </div>
        </div>
      )}

      {/* TeeBranch */}
      {isTeeBranch && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Qb_show)          && (<Badge label="Q"       value={Qb_show.toFixed(0)}   unit="L/h" />)}
            {Number.isFinite(Vb_show)          && (<Badge label="v"       value={Vb_show.toFixed(3)}   unit="m/s" />)}

          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Hmb_show)         && (<Badge label="hB" value={Hmb_show.toFixed(3)}  unit="m" title="Tee (branch) minor head loss" />)}
            {Number.isFinite(delta_Hsp) && (
              <Badge label="ΔHsp" value={delta_Hsp.toFixed(3)} unit="m.wc" title="Setpoint head delta" />
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(data?.pipe_mm)    && (<Badge label="D"       value={(+data.pipe_mm).toFixed(0)} unit="mm" />)}
             {Number.isFinite(Cb_show)     && <Badge label="C"     value={Cb_show.toFixed(2)} />}
            {Number.isFinite(Kb_show)          && (<Badge label="K"       value={Kb_show.toFixed(2)} />)}

          </div>
        </div>
      )}

      {/* Badge สำหรับ Four-Way */}
      {isFourWay && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {/* แถวที่ 1: Q / D / K */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Qfw_show)    && (<Badge label="Q"     value={Qfw_show.toFixed(0)}    unit="L/h" />)}
            {Number.isFinite(data?.pipe_mm) && (<Badge label="D"   value={(+data.pipe_mm).toFixed(0)} unit="mm" />)}
            {Number.isFinite(Kfw_show)    && (<Badge label="K"     value={Kfw_show.toFixed(2)} />)}
          </div>
          {/* แถวที่ 2: v / h_mi */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Vfw_show)    && (<Badge label="v"     value={Vfw_show.toFixed(3)}    unit="m/s" />)}
            {Number.isFinite(Hmfw_show)   && (<Badge label="h_mi"  value={Hmfw_show.toFixed(3)}   unit="m" title="Four-Way minor head loss" />)}
          </div>
        </div>
      )}

      {/* Badge สำหรับ Valve */}
      {isValve && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {/* แถว 1: Q / D / K */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Qv_show)          && (<Badge label="Q" value={Qv_show.toFixed(0)} unit="L/h" />)}
            {Number.isFinite(data?.pipe_mm)    && (<Badge label="D" value={(+data.pipe_mm).toFixed(0)} unit="mm" />)}
            {Number.isFinite(Kv_show)          && (<Badge label="K" value={Kv_show.toFixed(2)} />)}
          </div>
          {/* แถว 2: v / h_mi */}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(Vv_show)          && (<Badge label="v" value={Vv_show.toFixed(2)} unit="m/s" />)}
            {Number.isFinite(Hmv_show)         && (<Badge label="h_mi" value={Hmv_show.toFixed(2)} unit="m" title="Valve minor head loss (Bernoulli)" />)}
          </div>
        </div>
      )}

      {/* ⭐ Gauge node badges */}
      {isGauge && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(gaugeP) && (
              <Badge label="P" value={gaugeP.toFixed(2)} unit="bar" title="Gauge pressure" />
            )}
            {Number.isFinite(gaugeH) && (
              <Badge label="H" value={gaugeH.toFixed(2)} unit="m.wc" title="Gauge head" />
            )}
          </div>
        </div>
      )}

      {isWaterPump && (
        <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(WP_flow) && (
              <Badge label="FR" value={WP_flow.toFixed(0)} unit="Q/h" title="Pump Flow Rate" />
            )}
            {Number.isFinite(WP_head) && (
              <Badge label="Head" value={WP_head.toFixed(2)} unit="m.wc" title="Pump Head" />
            )}
            {Number.isFinite(WP_pressure) && (
              <Badge label="P" value={WP_pressure.toFixed(2)} unit="bar" title="Pump Head" />
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {Number.isFinite(WP_hp) && (
              <Badge label="HP" value={WP_hp.toFixed(2)} unit="hp" title="Pump Power" />
            )}


          </div>

        </div>
      )}



      {/* ====== Connectors ของ pipePVC เท่านั้น ====== */}
      {isPipePVC && !noConnectors &&
        connectors.map((c) => {
          const leftPct = `${Math.max(0, Math.min(100, c.x ?? 8))}%`;

          if (c.pos === "top") {
            return (
              <Handle
                key={c.id}
                id={c.id}
                type="source"
                position={Position.Top}
                style={{
                  ...squareHandleStyle,
                  left: leftPct,
                  transform: "translateX(-50%)",
                }}
              />
            );
          }

          return (
            <Handle
              key={c.id}
              id={c.id}
              type="source"
              position={Position.Bottom}
              style={{
                ...squareHandleStyle,
                left: leftPct,
                transform: "translateX(-50%)",
              }}
            />
          );
        })
      }

      {/* ปุ่ม +/− สำหรับ pipePVC เท่านั้น */}
      {isPipePVC && canAdd && (
        <>
          {/* Add top */}
          <button
            onClick={(e) => { e.stopPropagation(); data.onAddConnectorTopBottom(id, "top"); }}
            title={topCount >= MAX_CONNECTORS_PER_SIDE ? "ถึงลิมิตแล้ว" : "Add top connector"}
            disabled={topCount >= MAX_CONNECTORS_PER_SIDE}
style={{
  position: "absolute",
  top: -16, left: -16,          // ขยับออกนิดให้ไม่ทับขอบ
  width: 30, height: 30, borderRadius: 15,
  border: `2px solid ${border}`, // หนาขึ้นให้บาลานซ์กับขนาดใหม่
  background: topCount >= MAX_CONNECTORS_PER_SIDE ? "#f1f5f9" : "#fff",
  cursor: topCount >= MAX_CONNECTORS_PER_SIDE ? "not-allowed" : "pointer",
  fontSize: 18,
  lineHeight: "28px",            // ให้เครื่องหมาย + อยู่กลางวงกลม
  textAlign: "center",
  padding: 0,
  opacity: topCount >= MAX_CONNECTORS_PER_SIDE ? 0.6 : 1,
}}

          >+</button>

          {/* Add bottom */}
          <button
            onClick={(e) => { e.stopPropagation(); data.onAddConnectorTopBottom(id, "bottom"); }}
            title={bottomCount >= MAX_CONNECTORS_PER_SIDE ? "ถึงลิมิตแล้ว" : "Add bottom connector"}
            disabled={bottomCount >= MAX_CONNECTORS_PER_SIDE}
style={{
  position: "absolute",
  bottom: -16, left: -16,
  width: 30, height: 30, borderRadius: 15,
  border: `2px solid ${border}`,
  background: bottomCount >= MAX_CONNECTORS_PER_SIDE ? "#f1f5f9" : "#fff",
  cursor: bottomCount >= MAX_CONNECTORS_PER_SIDE ? "not-allowed" : "pointer",
  fontSize: 18,
  lineHeight: "28px",
  textAlign: "center",
  padding: 0,
  opacity: bottomCount >= MAX_CONNECTORS_PER_SIDE ? 0.6 : 1,
}}
          >+</button>
        </>
      )}

      {isPipePVC && canRemove && (
        <>
          {/* Remove top */}
<button
  style={{
    position: "absolute",
    top: -16,
    right: -16,

    width: 30,
    height: 30,
    borderRadius: 15,
    border: `2px solid ${border}`,
    background: "#fff",

    fontSize: 18,
    lineHeight: "28px",
    textAlign: "center",
    padding: 0,
  }}
>
  −
</button>


          {/* Remove bottom */}
<button
  style={{
    position: "absolute",
    bottom: -16,
    right: -16,

    width: 30,
    height: 30,
    borderRadius: 15,
    border: `2px solid ${border}`,
    background: "#fff",

    fontSize: 18,
    lineHeight: "28px",
    textAlign: "center",
    padding: 0,
  }}
>
  −
</button>

        </>
      )}
    </div>
  );

}





function DebugNode({ data, selected }) {
  // const { bg, border } = colorFor(data.kind, data.label);
  const { bg, border } = colorFor(data.kind, data.label, data.__paletteGroup); // ✅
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
function InjectNode({ id, data, selected }) {
  // const { bg, border } = colorFor(data.kind, data.label);
  const { bg, border } = colorFor(data.kind, data.label, data.__paletteGroup); // ✅
  const emoji = data.emoji || "⚡";
  const trigger = () => data?.onTrigger && data.onTrigger(id, data.topic ?? "", data.payload ?? "");
  return (
    <div
      style={{
        background: bg,
        border: `${selected ? 3 : 2}px solid ${border}`,
        borderRadius: 16,
        padding: "12px 14px",
        minWidth: 220,
        boxShadow: selected ? "0 0 0 3px rgba(37, 99, 235, 0.25)" : "0 1px 3px rgba(0,0,0,.08)",
      }}
    >
      {/* Output only */}
      <Handle id="out" type="source" position={Position.Right} style={makeHandleRight(border)} />
      <div style={{ display: "flex", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
          <div style={{ fontSize: 18 }}>{emoji}</div>
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, opacity: 0.65 }}>
              {(data.kind || "INJECT").toUpperCase()}
            </div>
            <div style={{ fontSize: 16, fontWeight: selected ? 900 : 800 }}>{data.label || "Inject"}</div>
          </div>
        </div>
        <button onClick={trigger} style={{ padding: "6px 10px", border: `1px solid ${border}`, borderRadius: 8, background: "#fff", cursor: "pointer" }}>
          Trigger
        </button>
      </div>
      <div style={{ marginTop: 8, fontSize: 12 }}>
        <div><strong>topic</strong>: <code>{data.topic ?? ""}</code></div>
        <div><strong>payload</strong>: <code>{String(data.payload ?? "")}</code></div>
      </div>
    </div>
  );
}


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
function DebugPanel({ debugLog, onClear, prettyJSON = true, onTogglePretty }) {
  const [pretty, setPretty] = useState(true); // true = JSON สวย, false = ย่อ (raw)
  return (
    <div style={{ height: "100%", padding: 10, background: "#fff", overflowY: "auto" }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <h3 style={{ margin: 0, fontWeight: 800 }}>Debug Panel</h3>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            onClick={(e) => { e.stopPropagation(); onTogglePretty && onTogglePretty(); }}
            style={{ fontSize: 12, padding: '4px 8px', border: '1px solid #e5e7eb', borderRadius: 6, background: '#f8fafc', cursor: 'pointer' }}
            title="Toggle Pretty/Raw JSON"
          >
            {prettyJSON ? 'Pretty' : 'Raw'}
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onClear && onClear(); }}
            style={{ fontSize: 12, padding: '4px 8px', border: '1px solid #e5e7eb', borderRadius: 6, background: '#f8fafc', cursor: 'pointer' }}
            title="Clear messages"
          >
            Clear
          </button>
        </div>
      </div>

      {debugLog.map((item, i) => {
        // รองรับทั้งรูปแบบสตริงเก่า และรูปแบบใหม่ { ts, entry }
        const isLegacyString = typeof item === 'string';
        const record = isLegacyString ? { ts: Date.now(), entry: item } : item;
        const time = new Date(record.ts).toLocaleTimeString();
        const isObj = record && typeof record.entry === 'object' && record.entry !== null;

        // สร้างสตริง JSON ตามโหมด
        const jsonStr = isObj
          ? JSON.stringify(record.entry, null, prettyJSON ? 2 : 0)
          : String(record.entry);

        return (
          <div key={i} style={{ marginBottom: 8 }}>
            <div style={{ fontSize: 11, opacity: 0.6, fontFamily: 'monospace' }}>[{time}]</div>
            {isObj ? (
              prettyJSON ? (
                <pre style={{
                  fontSize: 12, fontFamily: 'monospace',
                  background: '#f1f5f9', padding: 8, borderRadius: 6,
                  overflow: 'auto', maxHeight: 180
                }}>
{jsonStr}
                </pre>
              ) : (
                <div style={{
                  fontSize: 12, fontFamily: 'monospace',
                  background: '#f8fafc', padding: 6, borderRadius: 6,
                  whiteSpace: 'nowrap', overflowX: 'auto'
                }}>
                  {jsonStr}
                </div>
              )
            ) : (
              <div style={{ fontSize: 12, fontFamily: 'monospace', opacity: 0.9 }}>{jsonStr}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}



function PropertiesPanel(props) {
  
  const { node, setNodes, debugLog, depsForFocus, duplicateNode, makeDummyNode } = props;
  // const color = colorFor(node?.data.kind, node?.data.label);
  // const { node, ...rest } = props;
  const color = colorFor(node?.data.kind, node?.data.label, node?.data.__paletteGroup); // ✅
  
  const { bindFieldRef, onFocusCaptureField, onInputCaptureField } = useFocusKeeper(depsForFocus);

  if (!node) return (
    <div style={{ height: '100%', padding: 12, background: '#fff', overflowY: 'auto' }}>
      <h3 style={{ fontWeight: 800, margin: 0, marginBottom: 8 }}>Properties</h3>
      <div style={{ fontSize: 12, opacity: 0.7 }}>Select a node to edit its properties.</div>
    </div>
  );

  const isDummy = !!node.data?.__dummy; // ✅ ธงบอกโหมด dummy

  const updateData = (field, val) => {
    // อนุญาตแก้ไขได้เฉพาะ label เมื่อเป็น dummy
    if (isDummy && field !== "label") return;
    setNodes((nds) => nds.map((n) => (n.id === node.id ? { ...n, data: { ...n.data, [field]: val } } : n)));
  };

  const pastelGreenBtn = {
  fontSize: 12,
  padding: "6px 10px",
  borderRadius: 8,

  background: "#ecfdf5",          // เขียวพาสเทลอ่อน (emerald-50)
  border: "1px solid #a7f3d0",     // เขียวอ่อน (emerald-200)
  color: "#065f46",                // เขียวเข้ม อ่านชัด

  cursor: "pointer",
  fontWeight: 500,

  boxShadow: "0 1px 0 rgba(0,0,0,0.03)",
};

  return (
    <div style={{ height: '100%', padding: 12, background: '#fff', overflowY: 'auto' }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <h3 style={{ fontWeight: 800, margin: 0 }}>Properties</h3>
{node && (
  <div style={{ display: "flex", gap: 8 }}>
    <button
      onClick={(e) => { e.stopPropagation(); duplicateNode(node.id); }}
      style={pastelGreenBtn}
      title="Duplicate node (Ctrl+D)"
    >
      สำเนาโหนด
    </button>

    <button
      onClick={(e) => { e.stopPropagation(); makeDummyNode && makeDummyNode(node.id); }}
      style={pastelGreenBtn}
      title="Create dummy (copy all, read-only except label)"
    >
      สร้างดัมมี่
    </button>
  </div>
)}

      </div>

      <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 10 }}>
        Node ID: {node.id}{isDummy ? " (dummy)" : ""}
      </div>

      {/* Label (แก้ไขได้เสมอ) */}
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
        style={{ width: "100%", padding: 6, marginBottom: 10, border: `1px solid ${color.border}`, borderRadius: 8, background: "#fff" }}
      />

      {/* Kind (read-only เดิมอยู่แล้ว) */}
      <label style={{ fontSize: 12 }}>Kind</label>
      <input
        type="text"
        readOnly
        value={node.data.kind ?? ""}
        style={{ width: "100%", padding: 6, marginBottom: 14, border: `1px solid ${color.border}`, borderRadius: 8, background: "#f9fafb" }}
      />

      {/* ✅ ฟิลด์ทั้งหมดที่เหลือถูก disable เมื่อเป็น dummy */}
      <fieldset disabled={isDummy} style={{ opacity: isDummy ? 0.6 : 1 }}>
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
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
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
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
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
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
            >
              <option value={20}>4หุน</option>
              <option value={25}>6หุน</option>
            </select>
          </>
        )}

        {/* ===== Sprinkler 180° ===== */}
        {/* {node.data.kind === "sprinkler180" && (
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
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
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
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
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
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
            >
              <option value={20}>4หุน</option>
              <option value={25}>6หุน</option>
            </select>
          </>
        )} */}

{/* ===== DummyQ (Open End) ===== */}
{node.data.kind === "dummyQ" && (
  <>
    <label style={{ fontSize: 12 }}>อัตราการไหลที่ดึงออก (L/h)</label>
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
      data-fid="dummyq-flow_lph"
      ref={bindFieldRef("dummyq-flow_lph")}
      style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
    />

    {/* ✅ บังคับ pressure_bar = 0 (ไม่ให้กรอก) */}
    <div style={{ fontSize: 12, opacity: 0.75 }}>
      แรงดันที่ต้องการ: <b>0.00 bar</b> (ท่อปลายเปิด)
    </div>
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

            {/* ✅ ฟิลด์ใหม่: z (elevation) */}
            <label style={{ fontSize: 12 }}>ระดับความสูง z (เมตร จากระดับอ้างอิง)</label>
            <input
              type="number"
              step="any"
              value={node.data.z ?? ""}
              onChange={(e) => updateData("z", num(e.target.value, 0))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="pvc-z"
              ref={bindFieldRef("pvc-z")}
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
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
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
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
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
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
            />
          </>
        )}

        {/* ===== Elbow (ข้อต่อโค้ง) ===== */}
        {node.data.kind === "elbow" && (() => {
          const mat = String(node.data.material ?? "PVC");
          const ang = Number.isFinite(+node.data.angle) ? +node.data.angle : 90;
          const cv  = String(node.data.curve ?? "วงแคบ");
          const dmm = Number.isFinite(+node.data.pipe_mm) ? +node.data.pipe_mm : 24;

          // ค่าเริ่มต้นจากตาราง
          const autoK = nextAutoKForElbow(mat, ang, cv);
          const autoC = defaultCForMaterial(mat);

          // ฟังก์ชันอัปเดตที่ “คงค่าที่ผู้ใช้แก้เองไว้”
          const updateWithAutoK = (next) => {
            setNodes((nds) =>
              nds.map((n) => {
                if (n.id !== node.id) return n;

                const prev = n.data ?? {};
                const prevK = Number.isFinite(+prev.K) ? +prev.K : NaN;
                const prevAutoK = nextAutoKForElbow(prev.material ?? mat, prev.angle ?? ang, prev.curve ?? cv);

                // ถ้า K เดิม “ยังเป็นค่าอัตโนมัติ” ให้ปรับเป็นค่าอัตโนมัติใหม่
                const shouldOverwriteK = !Number.isFinite(prevK) || Math.abs(prevK - prevAutoK) < 1e-9;

                return {
                  ...n,
                  data: {
                    ...prev,
                    ...next,
                    // อัปเดต C อัตโนมัติเมื่อเปลี่ยนวัสดุ “ถ้า C ยังเท่าค่า default เดิม”
                    C:
                      (() => {
                        const prevC = Number.isFinite(+prev.C) ? +prev.C : NaN;
                        const oldAutoC = defaultCForMaterial(prev.material ?? mat);
                        const keepUserC = Number.isFinite(prevC) && Math.abs(prevC - oldAutoC) > 1e-9;
                        return keepUserC ? prevC : defaultCForMaterial(next.material ?? mat);
                      })(),
                    // อัปเดต K อัตโนมัติถ้าผู้ใช้ยังไม่ได้แก้เอง
                    K: shouldOverwriteK ? nextAutoKForElbow(next.material ?? mat, next.angle ?? ang, next.curve ?? cv) : prevK,
                  },
                };
              })
            );
          };

          return (
            <>
              {/* วัสดุ */}
              <label style={{ fontSize: 12 }}>ชนิดวัสดุ</label>
              <select
                value={mat}
                onChange={(e) => updateWithAutoK({ material: e.target.value })}
                onPointerDownCapture={stopAll} onKeyDown={stopAll} onWheel={stopAll}
                data-fid="elbow-material" ref={bindFieldRef("elbow-material")}
                style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
              >
                <option value="PVC">PVC</option>
                <option value="PE">PE</option>
              </select>

              {/* องศาโค้ง */}
              <label style={{ fontSize: 12 }}>องศาโค้ง</label>
              <select
                value={ang}
                onChange={(e) => updateWithAutoK({ angle: Number(e.target.value) })}
                onPointerDownCapture={stopAll} onKeyDown={stopAll} onWheel={stopAll}
                data-fid="elbow-angle" ref={bindFieldRef("elbow-angle")}
                style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
              >
                <option value={90}>90</option>
                <option value={45}>45</option>
              </select>

              {/* รัศมีโค้ง */}
              <label style={{ fontSize: 12 }}>รัศมีโค้ง</label>
              <select
                value={cv}
                onChange={(e) => updateWithAutoK({ curve: e.target.value })}
                onPointerDownCapture={stopAll} onKeyDown={stopAll} onWheel={stopAll}
                data-fid="elbow-curve" ref={bindFieldRef("elbow-curve")}
                style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
              >
                <option value="วงแคบ">วงแคบ</option>
                <option value="วงกว้าง">วงกว้าง</option>
              </select>

              {/* ขนาด (mm) */}
              <label style={{ fontSize: 12 }}>ขนาด</label>
              <select
                value={dmm}
                onChange={(e) => setNodes((nds) => nds.map((n) => n.id === node.id ? { ...n, data: { ...n.data, pipe_mm: Number(e.target.value) } } : n))}
                onPointerDownCapture={stopAll} onKeyDown={stopAll} onWheel={stopAll}
                data-fid="elbow-pipe_mm" ref={bindFieldRef("elbow-pipe_mm")}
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

              {/* C (Hazen-Williams) — คงค่า user ถ้าเปลี่ยนเอง; ค่า default เปลี่ยนตามวัสดุ */}
              <label style={{ fontSize: 12 }}>ค่า C (Hazen-Williams)</label>
              <input
                type="number" step="any"
                value={Number.isFinite(+node.data.C) ? +node.data.C : autoC}
                onChange={(e) => setNodes((nds) => nds.map((n) => n.id === node.id ? { ...n, data: { ...n.data, C: num(e.target.value, autoC) } } : n))}
                onPointerDownCapture={stopAll} onKeyDown={stopAll} onWheel={stopAll}
                data-fid="elbow-C" ref={bindFieldRef("elbow-C")}
                style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
              />

              {/* K (Bernoulli) — default อิง material/angle/curve; ผู้ใช้พิมพ์ทับได้ */}
              <label style={{ fontSize: 12 }}>ค่า K (Bernoulli)</label>
              <input
                type="number" step="any"
                value={Number.isFinite(+node.data.K) ? +node.data.K : autoK}
                onChange={(e) => setNodes((nds) => nds.map((n) => n.id === node.id ? { ...n, data: { ...n.data, K: num(e.target.value, autoK) } } : n))}
                onPointerDownCapture={stopAll} onKeyDown={stopAll} onWheel={stopAll}
                data-fid="elbow-K" ref={bindFieldRef("elbow-K")}
                style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
              />
            </>
          );
        })()}


        {/* ===== PVC Tee Branch Flow (TeeBranch) ===== */} 
        {node.data.kind === "TeeBranch" && (
          <>
            {/* 1) ชนิดวัสดุ */}
            <label style={{ fontSize: 12 }}>ชนิดวัสดุ</label>
            <select
              value={node.data.material ?? "PVC"}
              onChange={(e) => updateData("material", e.target.value)}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="teeflow-material"
              ref={bindFieldRef("teeflow-material")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            >
              <option value="PVC">PVC</option>
              <option value="PE">PE</option>
            </select>

            {/* 2) ขนาด (mm) */}
            <label style={{ fontSize: 12 }}>ขนาด (mm)</label>
            <select
              value={node.data.pipe_mm ?? 32}
              onChange={(e) => updateData("pipe_mm", num(e.target.value, 32))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="tee-pipe_mm"
              ref={bindFieldRef("tee-pipe_mm")}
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

            {/* 3) ค่า C */}
            <label style={{ fontSize: 12 }}>ค่า C</label>
            <input
              type="number"
              step="any"
              value={node.data.C ?? 150}
              onChange={(e) => updateData("C", num(e.target.value, 150))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="tee-C"
              ref={bindFieldRef("tee-C")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid " + "#e5e7eb", borderRadius: 8 }}
            />

            {/* 4) ค่า K (Bernoulli) */}
            <label style={{ fontSize: 12 }}>ค่า K (Bernoulli)</label>
            <input
              type="number"
              step="any"
              value={node.data.K ?? 1.5}
              onChange={(e) => updateData("K", num(e.target.value, 1.5))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="tee-K"
              ref={bindFieldRef("tee-K")}
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid " + "#e5e7eb", borderRadius: 8 }}
            />
          </>
        )}


        {/* ===== PVC Tee flow thru (TeeFlow) ===== */} 
        {node.data.kind === "TeeFlow" && (
          <>
            {/* 1) ชนิดวัสดุ */}
            <label style={{ fontSize: 12 }}>ชนิดวัสดุ</label>
            <select
              value={node.data.material ?? "PVC"}
              onChange={(e) => updateData("material", e.target.value)}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="teeflow-material"
              ref={bindFieldRef("teeflow-material")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            >
              <option value="PVC">PVC</option>
              <option value="PE">PE</option>
            </select>

            {/* 2) ขนาด (mm) */}
            <label style={{ fontSize: 12 }}>ขนาด (mm)</label>
            <select
              value={node.data.pipe_mm ?? 32}
              onChange={(e) => updateData("pipe_mm", num(e.target.value, 32))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="teeflow-pipe_mm"
              ref={bindFieldRef("teeflow-pipe_mm")}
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

            {/* 3) ค่า C */}
            <label style={{ fontSize: 12 }}>ค่า C</label>
            <input
              type="number"
              step="any"
              value={node.data.C ?? 150}
              onChange={(e) => updateData("C", num(e.target.value, 150))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="teeflow-C"
              ref={bindFieldRef("teeflow-C")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />

            {/* 4) ค่า K (Bernoulli) */}
            <label style={{ fontSize: 12 }}>ค่า K (Bernoulli)</label>
            <input
              type="number"
              step="any"
              value={node.data.K ?? 0.6}
              onChange={(e) => updateData("K", num(e.target.value, 0.6))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="teeflow-K"
              ref={bindFieldRef("teeflow-K")}
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />
          </>
        )}

        {/* ===== PVC Four-Way (Four-Way) ===== */} 
        {node.data.kind === "Four-Way" && (
          <>
            {/* 1) ชนิดวัสดุ */}
            <label style={{ fontSize: 12 }}>ชนิดวัสดุ</label>
            <select
              value={node.data.material ?? "PVC"}
              onChange={(e) => updateData("material", e.target.value)}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="fourway-material"
              ref={bindFieldRef("fourway-material")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            >
              <option value="PVC">PVC</option>
              <option value="PE">PE</option>
            </select>

            {/* 2) ขนาด (mm) */}
            <label style={{ fontSize: 12 }}>ขนาด (mm)</label>
            <select
              value={node.data.pipe_mm ?? 32}
              onChange={(e) => updateData("pipe_mm", num(e.target.value, 32))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="fourway-pipe_mm"
              ref={bindFieldRef("fourway-pipe_mm")}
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

            {/* 3) ค่า C */}
            <label style={{ fontSize: 12 }}>ค่า C</label>
            <input
              type="number"
              step="any"
              value={node.data.C ?? 150}
              onChange={(e) => updateData("C", num(e.target.value, 150))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="fourway-C"
              ref={bindFieldRef("fourway-C")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />

            {/* 4) ค่า K (Bernoulli) */}
            <label style={{ fontSize: 12 }}>ค่า K (Bernoulli)</label>
            <input
              type="number"
              step="any"
              value={node.data.K ?? 1.5}
              onChange={(e) => updateData("K", num(e.target.value, 1.5))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="fourway-K"
              ref={bindFieldRef("fourway-K")}
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />
          </>
        )}

        {/* ===== Valve (วาล์ว) ===== */}
        {node.data.kind === "valve" && (
          <>
            {/* 1) ชนิดวาล์ว */}
            <label style={{ fontSize: 12 }}>ชนิดวาล์ว</label>
            <select
              value={node.data.valve_type ?? "ball_valve"}
              onChange={(e) => {
                const newType = e.target.value;
                const defs = getValveDefaults(newType);

                // 1) เซ็ตชนิดวาล์ว
                updateData("valve_type", newType);

                // 2) เขียนค่า default เข้า state "ทุกครั้ง"
                updateData("C", defs.C);
                updateData("K", defs.K);
              }}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="valve-type"
              ref={bindFieldRef("valve-type")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            >
              <option value="ball_valve">บอลวาล์ว</option>
              <option value="butterfly_valve">บัตเตอร์ฟลายวาล์ว</option>
              <option value="gate_valve">เกตวาล์ว</option>
              <option value="globe_valve">โกลบวาล์ว</option>
              <option value="check_valve">เช็ควาล์ว</option>
              <option value="presure_reducing_valve">วาล์วลดความดัน</option>

            </select>

            {/* 2) ขนาดท่อ (mm) */}
            <label style={{ fontSize: 12 }}>ขนาด</label>
            <select
              value={node.data.pipe_mm ?? 32}
              onChange={(e) => updateData("pipe_mm", num(e.target.value, 32))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="valve-pipe_mm"
              ref={bindFieldRef("valve-pipe_mm")}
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

            {/* 3) ค่า C (ใช้ค่าตามชนิดวาล์วเป็น default) */}
            <label style={{ fontSize: 12 }}>ค่า C</label>
            <input
              type="number"
              step="any"
              // value={
              //   Number.isFinite(+node.data.C)
              //     ? node.data.C
              //     : getValveDefaults(node.data.valve_type ?? "ball_valve").C
              // }
              // onChange={(e) => updateData("C", num(e.target.value, getValveDefaults(node.data.valve_type ?? "ball_valve").C))}
              value={node.data.C ?? ""}              // ← อ่านตรงๆ
              onChange={(e) => updateData("C", num(e.target.value, node.data.C))}

              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="valve-C"
              ref={bindFieldRef("valve-C")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />

            {/* 4) ค่า K (Bernoulli) */}
            <label style={{ fontSize: 12 }}>ค่า K (Bernoulli)</label>
            <input
              type="number"
              step="any"
              // value={
              //   Number.isFinite(+node.data.K)
              //     ? node.data.K
              //     : getValveDefaults(node.data.valve_type ?? "ball_valve").K
              // }
              // onChange={(e) => updateData("K", num(e.target.value, getValveDefaults(node.data.valve_type ?? "ball_valve").K))}
              value={node.data.K ?? ""}              // ← อ่านตรงๆ
              onChange={(e) => updateData("K", num(e.target.value, node.data.K))}

              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="valve-K"
              ref={bindFieldRef("valve-K")}
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />
          </>
        )}


        {node.data.kind === 'inject' && (
          <div style={{ fontSize: 12, background: '#f8fafc', padding: 8, borderRadius: 6, border: '1px solid #e5e7eb', marginTop: 6 }}>
            <div><strong>topic</strong></div>
            <input
              type="text"
              value={node.data.topic ?? ''}
              onChange={(e) => updateData('topic', e.target.value)}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="inject-topic"
              ref={bindFieldRef('inject-topic')}
              style={{ width: '100%', padding: 6, marginBottom: 8, border: '1px solid #e5e7eb', borderRadius: 8, background: "#fff" }}
            />
            <div><strong>payload</strong></div>
            <input
              type="text"
              value={node.data.payload ?? ''}
              onChange={(e) => updateData('payload', e.target.value)}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="inject-payload"
              ref={bindFieldRef('inject-payload')}
              style={{ width: '100%', padding: 6, border: '1px solid #e5e7eb', borderRadius: 8, background: "#fff" }}
            />
          </div>
        )}

        {node.data.kind === "HL" && (
          <>
            <label style={{ fontSize: 12 }}>Diff_rate (%)</label>
            <input
              type="number"
              step="any"
              value={node.data.diff_rate ?? ""}
              onChange={(e) => updateData("diff_rate", num(e.target.value, 0))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onWheel={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="h0-diff_rate"
              ref={bindFieldRef("h0-diff_rate")}
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8, background: "#fff" }}
            />
          </>
        )}

        {/* ===== Water Pump (WaterPump) ===== */}
        {node.data.kind === "WaterPump" && (
          <>
            <label style={{ fontSize: 12 }}>Pump Head (m.wc)</label>
            <input
              type="number"
              step="any"
              value={node.data.h_pump ?? 0}
              onChange={(e) => updateData("h_pump", num(e.target.value, 0))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="wp-head"
              ref={bindFieldRef("wp-head")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />

            <label style={{ fontSize: 12 }}>Flow Rate (Q/h)</label>
            <input
              type="number"
              step="any"
              value={node.data.flow_qph ?? 0}
              onChange={(e) => updateData("flow_qph", num(e.target.value, 0))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="wp-qph"
              ref={bindFieldRef("wp-qph")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />

            <label style={{ fontSize: 12 }}>z (elevation, m)</label>
            <input
              type="number"
              step="any"
              value={node.data.z ?? 0}
              onChange={(e) => updateData("z", num(e.target.value, 0))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="wp-z"
              ref={bindFieldRef("wp-z")}
              style={{ width: "100%", padding: 6, marginBottom: 10, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />

            <label style={{ fontSize: 12 }}>HP (แรงม้า)</label>
            <input
              type="number"
              step="any"
              value={node.data.hp ?? 0}
              onChange={(e) => updateData("hp", num(e.target.value, 0))}
              onPointerDownCapture={stopAll}
              onKeyDown={stopAll}
              onFocusCapture={onFocusCaptureField}
              onInput={onInputCaptureField}
              data-fid="wp-hp"
              ref={bindFieldRef("wp-hp")}
              style={{ width: "100%", padding: 6, marginBottom: 14, border: "1px solid #e5e7eb", borderRadius: 8 }}
            />
          </>
        )}

      </fieldset>

      <pre style={{ fontSize: 12, background: '#f1f5f9', padding: 8, borderRadius: 6, overflowX: 'auto', marginTop: 8 }}>
        {JSON.stringify(node.data, null, 2)}
      </pre>
    </div>
  );
}

const Badge = ({ label, value, unit, title }) => (
  <div
    title={title || `${label} ${value} ${unit || ""}`}
    style={{
      fontSize: 12,
      lineHeight: 1,
      padding: "3px 6px",
      border: "1px solid #e2e8f0",
      borderRadius: 8,
      background: "#ffffff",
      display: "inline-flex",
      gap: 6,
      alignItems: "baseline",
      boxShadow: "0 1px 0 rgba(0,0,0,0.03)",
    }}
  >
    <span style={{ opacity: 0.7 }}>{label}</span>
    <strong style={{ fontWeight: 800 }}>{value}</strong>
    {unit ? <span style={{ opacity: 0.7 }}>{unit}</span> : null}
  </div>
);

// --- Hydraulics helpers for pipePVC (SI units) ---
const toNumber = (v, def = 0) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : def;
};


/** รวมอัตราการไหล L/h จากทุกเอาต์พุตของท่อ (out + connectors) แบบปลอดลูป
 *  ปรับเพิ่ม:
 *    - ถ้าเจอ "dummy node" → ปฏิบัติเป็นใบ (leaf) ที่มี Q คงที่ = data.flow_lph
 *    - ถ้าโหนดปัจจุบันไม่มีเอาต์พุตใด ๆ → ใช้ค่า flow_lph ของโหนดนั้นเป็น Q (leaf)
 */
// ===== helper: รวม Q จาก downstream (รองรับ connectors ทุกชนิด) =====
function sumDownstreamFlowLph(node, nodesArr, edgesArr) {
  if (!node) return 0;

  // helper: อ่าน Q ของ "โหนดนี้เอง" หรือ "โหนดปลายทาง"
  const readFlow = (n) => {
    const q1 = Number(n?.data?.flow_lph);
    const q2 = Number(n?.data?._calc?.flow_lph);
    let q = Number.isFinite(q1) ? q1 : (Number.isFinite(q2) ? q2 : 0);
    if (!Number.isFinite(q) || q < 0) q = 0;
    return q;
  };

  // 1) รวบรวม connector ids ของ node นี้ (ถ้ามี)
  const connectorIds = Array.isArray(node?.data?.connectors)
    ? node.data.connectors.map((c) => c?.id).filter(Boolean)
    : [];

  // 2) เลือก outgoing edges ที่นับเป็นเอาต์พุตจริง (main out + connectors)
  const isMainOut = (h) => !h || h === "out";
  const outEdges = edgesArr.filter(
    (e) =>
      e.source === node.id &&
      (isMainOut(e.sourceHandle) || connectorIds.includes(e.sourceHandle))
  );

  // 3) ถ้าไม่มีเอาต์พุตเลย → treat เป็น leaf → ใช้ Q ของโหนดนี้เอง
  if (outEdges.length === 0) {
    return readFlow(node);
  }

  // 4) รวม Q จากโหนดปลายทาง
  let total = 0;
  for (const e of outEdges) {
    const tgt = nodesArr.find((x) => x.id === e.target);
    if (!tgt) continue;

    // gauge / HL ฯลฯ ที่ไม่มี flow_lph จริงจะให้ 0 โดยอัตโนมัติ
    total += readFlow(tgt);
  }
  return total;
}






/** Compute velocity (m/s) and Hazen–Williams head loss hf (m) for given segment */
function computePipeHydraulics({ flow_lph, pipe_mm, L_m, C }) {
  const d_m = toNumber(pipe_mm, 0) / 1000;     // mm -> m
  const L   = Math.max(0, toNumber(L_m, 0));   // m
  const Cw  = Math.max(1, toNumber(C, 140));   // Hazen–Williams, default PVC ~ 140
  const Q_m3s = Math.max(0, toNumber(flow_lph, 0)) / (1000 * 3600); // L/h -> m³/s

  // velocity v = Q / A
  const A = d_m > 0 ? Math.PI * (d_m * d_m) / 4 : 0;
  const v_ms = (A > 0 ? Q_m3s / A : 0);

  // Hazen–Williams (SI): hf (m) for length L
  // hf = 10.67 * L * Q^1.852 / (C^1.852 * d^4.87)
  let hf_m = 0;
  if (L > 0 && d_m > 0 && Cw > 0 && Q_m3s > 0) {
    // hf_m = 10.67 * (Q_m3s ** 1.852) / ((Cw ** 1.852) * (d_m ** 4.87));
    hf_m = 10.67 * L * (Q_m3s ** 1.852) / ((Cw ** 1.852) * (d_m ** 4.87));
  }

  return { v_ms, hf_m, Q_m3s };
}

// ---------- Edge payload helpers ----------
const buildPipePayload = (node) => {
  const toNumber = (v, d = 0) => (Number.isFinite(+v) ? +v : d);

  return {
    kind: "pipePVC",
    nodeId: node.id,
    Q_Lph:      toNumber(node?.data?.flow_lph, 0),
    pipe_mm:    toNumber(node?.data?.pipe_mm, 0),
    L_m:        toNumber(node?.data?.L_m, 0),
    v_mps:      toNumber(node?.data?._calc?.v_ms, 0),
    hf_m:       toNumber(node?.data?._calc?.hf_m, 0),
    updatedAt:  new Date().toISOString(),
  };
};

// label ที่สั้นพอสำหรับ edge (เลี่ยง label ยาว)
const labelForPayload = (p) =>
  `Q=${p.Q_Lph} L/h | Ø=${p.pipe_mm} mm | L=${p.L_m} m | v=${p.v_mps.toFixed?.(3) ?? p.v_mps} m/s | hf=${p.hf_m.toFixed?.(2) ?? p.hf_m} m`;

// เปรียบเทียบแบบตื้น ๆ กัน setEdges ซ้ำโดยไม่จำเป็น
const shallowSamePayload = (a, b) => {
  if (!a || !b) return false;
  const eps = 1e-9;
  const same =
    a.kind === b.kind &&
    a.nodeId === b.nodeId &&
    a.pipe_mm === b.pipe_mm &&
    a.L_m === b.L_m &&
    a.Q_Lph === b.Q_Lph &&
    Math.abs((a.v_mps ?? 0) - (b.v_mps ?? 0)) < eps &&
    Math.abs((a.hf_m ?? 0) - (b.hf_m ?? 0)) < eps;
  return same;
};

const nodeTypes = { device: DeviceNode, debug: DebugNode, inject: InjectNode };


/********************************* App ***************************************/
export default function App() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [rfInstance, setRfInstance] = useState(null);  
  const [selectedId, setSelectedId] = useState(null);
  const [debugLog, setDebugLog] = useState([]);
  const [selectedEdge, setSelectedEdge] = useState(null);
  const [prettyJSON, setPrettyJSON] = useState(true);
  // ✅ โหนด pipePVC ที่จะใช้เปิดกราฟ
  const [pipeChartId, setPipeChartId] = useState(null);

  // ===== Flow Save/Load (Export/Import JSON) =====
  const importFileRef = useRef(null);

  const buildFlowSnapshot = useCallback(() => {
    // React Flow instance บางเวอร์ชันมี toObject()
    if (rfInstance && typeof rfInstance.toObject === "function") {
      const obj = rfInstance.toObject();
      return {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        nodes: obj.nodes ?? nodes,
        edges: obj.edges ?? edges,
        viewport: obj.viewport ?? null,
      };
    }

    // fallback
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      nodes,
      edges,
      viewport: null,
    };
  }, [rfInstance, nodes, edges]);

  const exportFlowToJson = useCallback(() => {
    try {
      const snap = buildFlowSnapshot();
      const text = JSON.stringify(snap, null, 2);
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      const ts = new Date().toISOString().replace(/[:.]/g, "-");
      a.href = url;
      a.download = `flow-${ts}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      addLog?.(`[FLOW] Exported JSON (${snap.nodes?.length ?? 0} nodes, ${snap.edges?.length ?? 0} edges)`);
    } catch (err) {
      console.error(err);
      addLog?.(`[FLOW] Export failed: ${String(err?.message || err)}`);
      alert("Export failed (ดู console)");
    }
  }, [buildFlowSnapshot]);

  const requestImportJson = useCallback(() => {
    importFileRef.current?.click();
  }, []);

  const importFlowFromFile = useCallback((file) => {
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = String(reader.result || "");
        const obj = JSON.parse(raw);

        const nextNodes = Array.isArray(obj?.nodes) ? obj.nodes : null;
        const nextEdges = Array.isArray(obj?.edges) ? obj.edges : null;

        if (!nextNodes || !nextEdges) {
          alert("JSON ไม่ถูกต้อง: ต้องมี nodes[] และ edges[]");
          return;
        }

        // reset selection/edge selection
        setSelectedId(null);
        setSelectedEdge(null);

        // load
        setNodes(nextNodes);
        setEdges(nextEdges);

        // restore viewport (ถ้ามีและ instance รองรับ)
        if (obj?.viewport && rfInstance && typeof rfInstance.setViewport === "function") {
          const { x, y, zoom } = obj.viewport;
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom)) {
            rfInstance.setViewport({ x, y, zoom }, { duration: 0 });
          }
        } else if (rfInstance && typeof rfInstance.fitView === "function") {
          // fallback: fit view
          setTimeout(() => rfInstance.fitView({ padding: 0.2 }), 0);
        }

        addLog?.(`[FLOW] Imported JSON (${nextNodes.length} nodes, ${nextEdges.length} edges)`);
      } catch (err) {
        console.error(err);
        addLog?.(`[FLOW] Import failed: ${String(err?.message || err)}`);
        alert("Import failed (ดู console)");
      }
    };
    reader.readAsText(file);
  }, [rfInstance, setNodes, setEdges, setSelectedId, setSelectedEdge]);


  
  // === Resizable split (Debug top / Properties bottom) ===
  const rightColRef = useRef(null);
  const [split, setSplit] = useState(0.5); // 0..1 → proportion for Debug (top)
  const isDraggingSplit = useRef(false);

  const onSplitMouseDown = useCallback((e) => {
    e.preventDefault();
    isDraggingSplit.current = true;
  }, []);
  
  // ช่วยเทียบเลขกันอัปเดตซ้ำ
  const nearlyEq = (a,b,eps=1e-9) =>
    Number.isFinite(a) && Number.isFinite(b) && Math.abs(a-b) <= eps;

    useEffect(() => {
        const onMove = (e) => {
        if (!isDraggingSplit.current) return;
        const rect = rightColRef.current?.getBoundingClientRect();
        if (!rect) return;
        const y = e.clientY - rect.top;
        const next = Math.min(0.85, Math.max(0.15, y / rect.height));
        setSplit(next);
        };
        const onUp = () => {
        isDraggingSplit.current = false;
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        };
    }, []);


    useEffect(() => {
        setNodes(prev => {
        let changedAny = false;
        const eps = 1e-6;

        const nodesMap = new Map(prev.map(n => [n.id, n]));
        // ✅ helper: เดินย้อน upstream ไปเรื่อย ๆ จนเจอโหนดที่มี h_pump หรือ p_pump/pressure_bar
        const findUpstreamHydraulicNode = (startId) => {
        const visited = new Set();
        let curId = startId;

        for (let hop = 0; hop < 30; hop++) {
            if (!curId || visited.has(curId)) break;
            visited.add(curId);

            const inEdge = edges.find(e => e.target === curId);
            if (!inEdge) break;

            const src = nodesMap.get(inEdge.source);
            if (!src) break;

            const srcH = num(src.data?.h_pump, NaN);
            // const srcP = num(src.data?.p_pump ?? src.data?.pressure_bar, NaN);
            const srcP = num(src.data?.pressure_bar ?? src.data?.p_pump, NaN);


            // เจอโหนดที่มีค่าจริงแล้ว → คืนทันที
            if (Number.isFinite(srcH) || Number.isFinite(srcP)) return src;

            // ยังไม่เจอ → ย้อนต่อ
            curId = src.id;
        }
        return null;
        };


        const next = prev.map(n => {
            const kind = String(n?.data?.kind || "").toLowerCase();

            // ✅ ใหม่: ถ้าเป็น dummy → อนุญาตให้ “คนอื่น” อ่านค่าไปใช้ได้
            //          แต่ “ห้ามเขียนทับ” ค่าของโหนดนี้เอง (freeze snapshot)
            if (n?.data?.__dummy) {
            return n;  // ไม่คำนวณ/ไม่อัปเดตค่าในตัว dummy เอง
            }

            // ✅ 2) WaterPump: คำนวณ P = H/10.197 ทุกครั้งที่ h_pump เปลี่ยน
// ✅ 2) WaterPump (Basic): สร้างค่าแรงดันมาตรฐาน pressure_bar จาก h_pump
if (kind === "waterpump") {
  const H = num(n.data?.h_pump, NaN); // head (m)
  if (!Number.isFinite(H)) return n;

  const newP = H / 10.197;           // bar
  const prevP = num(n.data?.p_pump, NaN);
  const prevPB = num(n.data?.pressure_bar, NaN);
  const eps = 1e-6;

  // กัน loop: ถ้าทั้ง p_pump และ pressure_bar เท่าเดิมแล้ว ไม่ต้องอัปเดต
  if (
    Number.isFinite(prevP) && Math.abs(prevP - newP) <= eps &&
    Number.isFinite(prevPB) && Math.abs(prevPB - newP) <= eps
  ) {
    return n;
  }

  changedAny = true;
  return {
    ...n,
    data: {
      ...n.data,
      p_pump: newP,
      pressure_bar: newP,   // ✅ contract หลักสำหรับ downstream
    },
  };
}


            /* ===== A) pipePVC: รวม Q และคำนวณไฮดรอลิก + F_i, H_major + P(bar) ===== */
            if (kind === "pipepvc") {
              // --- 1) หาเส้นที่ "เข้ามา" (target = n.id)
              const inEdge = edges.find(
                (e) => e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
              );
              const src = inEdge ? nodesMap.get(inEdge.source) : null;

              // เดิมใช้ delta_Hsp เพื่อสะสม head loss
              const src_delta_Hsp = num(src?.data?.delta_Hsp, 0);

              // ⭐ ใหม่: อ่าน h_pump จากโหนดก่อนหน้า
              // ถ้าโหนดก่อนหน้าเป็น WaterPump และยังไม่มี h_pump แต่มี pump_head
              // จะ fallback ไปใช้ pump_head แทน
              // อ่าน h_pump จากโหนดก่อนหน้า (fallback สำหรับเวอร์ชันเก่า)
              // อ่านแรงดัน upstream (bar) ก่อน
              // ===== READ UPSTREAM HEAD / PRESSURE CORRECTLY =====
              const srcH = num(
                src?.data?.h_pump ??
                src?.data?.pump_head ??
                src?.data?.H0,
                NaN
              );

              const srcP = num(
                src?.data?.p_pump ??
                src?.data?.pressure_bar ??
                NaN
              );

              // 🔥 ถ้า upstream มีแต่ P → แปลงเป็น H
              const src_h_pump = Number.isFinite(srcH)
                ? srcH
                : (Number.isFinite(srcP) ? srcP * 10.197 : NaN);

              // 🔥 ถ้า upstream มีแต่ H → แปลง P จาก H
              const src_p_pump = Number.isFinite(srcP)
                ? srcP
                : (Number.isFinite(src_h_pump) ? src_h_pump / 10.197 : NaN);

              console.log("[PIPE]", n.id,"IN:", src_h_pump, "bar:",src_p_pump);



              // --- 2) ตรวจเอาต์พุตที่เชื่อมจริง (รวม main outlet + connectors)
              const isMainOut = (h) => !h || h === "out";
              const mainOutConnected = edges.some(
                (e) => e.source === n.id && isMainOut(e.sourceHandle)
              );

              const connectorIds = Array.isArray(n.data?.connectors)
                ? n.data.connectors.map((c) => c.id)
                : [];
              const connectedConnectorIds = new Set(
                edges
                  .filter(
                    (e) => e.source === n.id && connectorIds.includes(e.sourceHandle)
                  )
                  .map((e) => e.sourceHandle)
              );

              const connectorCount = connectedConnectorIds.size;
              const outDegree = connectorCount + (mainOutConnected ? 1 : 0);
              const N = outDegree;

              // --- 3) Q: ถ้าไม่มีเอาต์พุตเลย ให้ Q = 0
              let total_flow_lph = sumDownstreamFlowLph(n, prev, edges);
              if (outDegree === 0) total_flow_lph = 0;

              // --- 4) พารามิเตอร์ท่อ
              const pipe_mm = Number(n.data?.pipe_mm ?? 24);
              const L_m = Number(n.data?.L_m ?? 1);
              const C = Number(n.data?.C ?? 150);
              const g = 9.80665;

              // --- 5) คำนวณไฮดรอลิก (Hazen–Williams)
              const { v_ms, hf_m } = computePipeHydraulics({
                flow_lph: total_flow_lph,
                pipe_mm,
                L_m,
                C,
              });

              // --- 6) Christiansen factor
              const F_i = N > 0 ? 0.33 + 0.5 / N + 0.17 / (N * N) : 0;
              const H_hazen = N > 0 ? F_i * hf_m : 0;

              // --- 7) Bernoulli correction (minor loss)
              let h_bernoulli = 0;
              if (connectorCount >= 1 && !mainOutConnected) {
                const N_conn = connectorCount;
                const Lb = N_conn === 1 ? L_m / 2 : L_m / (N_conn);
                const Kb = 0.5; // ค่าเริ่มต้นปลายเปิด
                h_bernoulli = Kb * (v_ms * v_ms) / (2 * g) * (Lb / L_m);
              } else if (connectorCount >= 1) {
                const N_conn = connectorCount;
                const Lb = N_conn === 1 ? L_m / 2 : L_m / (N_conn + 1);
                const Kb = 0.3; // ลดลงเล็กน้อยเพราะเป็น flow-through branch
                h_bernoulli = Kb * (v_ms * v_ms) / (2 * g) * (Lb / L_m);
              }

              // --- 8) รวมผลทั้งหมด
              const H_total = H_hazen + h_bernoulli;
              const new_delta_Hsp = src_delta_Hsp + H_total;

              // ⭐ ใหม่: h_pump ของท่อนี้ = h_pump ของโหนดก่อนหน้า - H_total
              // head ปลายท่อ = head ต้นทาง - head loss
// --- (เพิ่มก่อนคำนวณ new_h_pump) อ่าน z ของต้นทางและปลายทาง
const z_src = num(src?.data?.z, 0);
const z_cur = num(n.data?.z, 0);
const delta_z = z_cur - z_src; // + = ปลายทางสูงกว่า

// --- new head including elevation effect
const new_h_pump = Number.isFinite(src_h_pump)
  ? (src_h_pump - H_total - delta_z)
  : NaN;

const new_p_pump = Number.isFinite(new_h_pump)
  ? (new_h_pump / 10.197)
  : (Number.isFinite(src_p_pump) ? (src_p_pump - (H_total + delta_z) / 10.197) : NaN);

              // --- 9) คำนวณแรงดันปลายท่อ (bar)
              const srcP_bar = num(src?.data?.pressure_bar, NaN);
              const srcH0_m = num(src?.data?.H0, NaN);
              let new_pressure_bar = NaN;
if (Number.isFinite(srcP_bar)) {
  // ✅ Basic fix: pressure_bar should include elevation effect too
  new_pressure_bar = Math.max(0, srcP_bar - (H_total + delta_z) / 10.197);
} else if (Number.isFinite(srcH0_m)) {
  // (คงเดิมไว้ก่อน ไม่แตะสาย H0/delta_Hsp เพื่อลดผลกระทบ)
  new_pressure_bar = Math.max(0, (srcH0_m - new_delta_Hsp) / 10.197);
}


              // --- 10) ตรวจว่ามีการเปลี่ยนแปลงหรือไม่
              const prev_flow_lph = num(n.data.flow_lph, -1);
              const prev_v = num(n.data._calc?.v_ms, -1);
              const prev_hf = num(n.data._calc?.hf_m, -1);
              const prev_Fi = num(n.data.F_i, -1);
              const prev_H_hazen = num(n.data.H_hazen, -1);
              const prev_hb = num(n.data._calc?.h_bernoulli, -1);
              const prev_delta_Hsp = num(n.data.delta_Hsp, -1);
              const prev_pressure = num(n.data.pressure_bar, NaN);
              const prev_outDegree = Number(n.data?._calc?.outDegree ?? -1);

              // ⭐ ใหม่: เก็บค่าเดิมของ h_pump เพื่อตรวจ changed
              const prev_h_pump = num(n.data.h_pump, NaN);

              const changed =
                prev_outDegree !== outDegree ||
                Math.abs(prev_flow_lph - total_flow_lph) > eps ||
                Math.abs(prev_v - v_ms) > eps ||
                Math.abs(prev_hf - hf_m) > eps ||
                Math.abs(prev_Fi - F_i) > eps ||
                Math.abs(prev_H_hazen - H_hazen) > eps ||
                Math.abs(prev_hb - h_bernoulli) > eps ||
                Math.abs(prev_delta_Hsp - new_delta_Hsp) > eps ||
                (Number.isFinite(new_pressure_bar)
                  ? Math.abs(prev_pressure - new_pressure_bar) > eps
                  : Number.isFinite(prev_pressure)) ||
                // ⭐ ถ้า h_pump เปลี่ยนก็ถือว่า changed
                (Number.isFinite(new_h_pump)
                  ? Math.abs(prev_h_pump - new_h_pump) > eps
                  : Number.isFinite(prev_h_pump));

              if (!changed) return n;

              // --- 11) อัปเดตโหนด
              changedAny = true;
              return {
                ...n,
                data: {
                  ...n.data,
                  flow_lph: total_flow_lph,
                  F_i,
                  H_hazen,
                  H_minor: h_bernoulli,
                  delta_Hsp: new_delta_Hsp,

                  // ✅ เขียนค่า head และ pressure ของท่อให้ถูก field
                  h_pump: Number.isFinite(new_h_pump)
                    ? new_h_pump
                    : src_h_pump,      // m.wc
                  p_pump: Number.isFinite(new_p_pump)
                    ? new_p_pump
                    : src_p_pump,      // bar

                  pressure_bar: Number.isFinite(new_pressure_bar)
                    ? new_pressure_bar
                    : undefined,

                  _calc: {
                    ...n.data?._calc,
                    v_ms,
                    H_in: src_h_pump,
                    H_out: new_h_pump,
                    H_loss: H_total,
                    delta_z,
                    z_src,
                    z_cur,
                    L_m: L_m,
                    hf_m,
                    h_bernoulli,
                    flow_lpm: total_flow_lph / 60,
                    outDegree,
                  },
                },
              };

            }




            /* ===== B) HL ===== */
            /* ===== B) HL ===== */
            if (kind === "hl") {
              const inEdge = edges.find(e =>
                e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
              );
              const src = inEdge ? nodesMap.get(inEdge.source) : null;

              // อ่านค่าได้ปกติแม้ src จะเป็น dummy
              const srcP = num(src?.data?.pressure_bar, 0);
              const diff_rate = num(n.data.diff_rate, 0) / 100.0;
              // const newH0 = 10.197 * srcP * (1 + diff_rate);
              const newH0 = 10.197 * srcP * diff_rate;
              const new_Hsp = num(src?.data?.delta_Hsp);
              const new_H_minor = num(src?.data?.H_minor, 0);

              const prevH0 = num(n.data.H0, -1);
              const prev_Hsp = num(n.data.Hsp, -1);
              const prev_H_minor = num(n.data.H_minor, -1);

              const changed =
                Math.abs(prevH0 - newH0) > eps ||
                Math.abs(prev_Hsp - new_Hsp) > eps ||
                Math.abs(prev_H_minor - new_H_minor) > eps;

              if (!changed) return n;

              changedAny = true;
              return {
                ...n,
                data: { ...n.data, H_minor: new_H_minor, H0: newH0, Hsp: new_Hsp },
              };
            }

           


            /* ===== C) Gauge: อ่าน h_pump / p_pump จากโหนดต้นทาง (WaterPump / PipePVC / ท่อใด ๆ) ===== */
            /* ===== C) Gauge: อ่าน h_pump / p_pump จากโหนดต้นทาง (WaterPump / PipePVC / ท่อใด ๆ) ===== */
            if (kind === "gauge") {
            // ✅ หา upstream จริง (ไล่ย้อนหลาย hop)
            const src = findUpstreamHydraulicNode(n.id);

            // ✅ ถ้าไม่มี upstream → reset เป็น 0
            if (!src) {
                const prevH = num(n.data?.h_pump, 0);
                const prevP = num(n.data?.p_pump, 0);

                if (nearlyEq(prevH, 0, eps) && nearlyEq(prevP, 0, eps)) return n;

                changedAny = true;
                return {
                ...n,
                data: {
                    ...GAUGE_DEFAULT,
                    ...n.data,
                    h_pump: 0,
                    p_pump: 0,
                    pressure_bar: 0,
                },
                };
            }

            // 1) ดึงค่า head/pressure จาก upstream node ที่เจอ
            const srcH = num(src.data?.h_pump, NaN); // m.wc
            // const srcP = num(src.data?.p_pump ?? src.data?.pressure_bar, NaN); // bar
            const srcP = num(src.data?.pressure_bar ?? src.data?.p_pump, NaN); // bar (prefer pressure_bar)


            let new_h = 0;
            let new_p = 0;

            if (Number.isFinite(srcH)) {
                new_h = srcH;
                new_p = Number.isFinite(srcP) ? srcP : (srcH / 10.197);
            } else if (Number.isFinite(srcP)) {
                new_p = srcP;
                new_h = srcP * 10.197;
            }




            const prev_h = num(n.data?.h_pump, 0);
            const prev_p = num(n.data?.p_pump, 0);

const changed =
  !nearlyEq(prev_h, new_h, eps) ||
  !nearlyEq(prev_p, new_p, eps);

if (!changed) return n;


            changedAny = true;
            return {
                ...n,
data: {
  ...GAUGE_DEFAULT,
  ...n.data,
  h_pump: new_h,
  p_pump: new_p,
  pressure_bar: new_p,
},

            };
            }









            /* ===== C) Sprinkler ===== */
            if (kind.startsWith("sprinkler")) {
            const inEdge = edges.find(e =>
                e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
            );
            const src = inEdge ? nodesMap.get(inEdge.source) : null;

            const src_delta_Hsp = num(src?.data?.delta_Hsp, 0);
            // const newH0 = 10.00 * n.data.pressure_bar;
            const newH0 = 10.197 * n.data.pressure_bar;
            
            
            const prevH0 = num(n.data.H0, -1);
            const prev_Hsp = num(n.data.Hsp, -1);
            const prev_delta_Hsp = num(n.data.delta_Hsp, -1);

            const changed =
                Math.abs(prevH0 - newH0) > eps ||
                Math.abs(prev_Hsp - src_delta_Hsp) > eps ||
                Math.abs(prev_delta_Hsp - src_delta_Hsp) > eps;

            if (!changed) return n;

            changedAny = true;
            return {
                ...n,
                data: { ...n.data, H0: newH0, H_minor:newH0, Hsp: src_delta_Hsp, delta_Hsp: src_delta_Hsp }
            };
            }

if (n?.data?.kind?.toLowerCase() === "elbow") {
  // หาเส้นที่ "เข้ามา" (target = n.id) ผ่าน handle 'in' หรือไม่ได้ระบุ
  const inEdge = edges.find(
    (e) => e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
  );
  const src = inEdge ? nodesMap.get(inEdge.source) : null;

  const src_delta_Hsp = num(src?.data?.delta_Hsp, 0); // delta_Hsp ของโหนดอินพุท

const src_z = num(src?.data?.z, 0);
const z_here = num(n?.data?.z, 0);
const delta_z = z_here - src_z; // + = ยกสูงขึ้น → head เหลือลดลง


  // 1) รวม Q จาก downstream ให้เหมือน TeeFlow / pipePVC
  const total_flow_lph = sumDownstreamFlowLph(n, prev, edges);
  const flow_lph = Number.isFinite(total_flow_lph) ? total_flow_lph : 0;

  // 2) ดึงพารามิเตอร์
  const pipe_mm = Number(n.data?.pipe_mm ?? 24);
  const material = n.data?.material ?? "PVC";
  const angle = n.data?.angle ?? 90;
  const curve = n.data?.curve ?? "วงแคบ";

  // 3) เลือก K: ใช้ค่าที่ผู้ใช้กรอกก่อน หากไม่มีค่อย fallback จากตาราง
  const K_eff = Number.isFinite(+n.data?.K) ? +n.data.K : elbowK(material, angle, curve);

  // 4) คำนวณ v และ H_mi (ต้องคำนวณก่อนนำไปใช้ propagate head!)
  const v_ms = velocityFromFlowLphAndD(flow_lph, pipe_mm); // m/s
  const H_mi = Number.isFinite(v_ms) ? (K_eff * v_ms * v_ms) / (2 * G_STD) : NaN;

  // 4.1) ΔHsp สะสม
  const new_delta_Hsp = (Number.isFinite(H_mi) ? H_mi : 0) + src_delta_Hsp;

  // 5) ✅ carry-forward head/pressure ผ่าน Elbow (หัก minor loss ด้วย H_mi ที่คำนวณแล้ว)
  const srcH_in = num(src?.data?.h_pump, NaN); // m.wc
  const srcP_in = num(src?.data?.pressure_bar ?? src?.data?.p_pump, NaN); // bar (prefer pressure_bar)

  let H_out = NaN;
  let P_out = NaN;

  if (Number.isFinite(H_mi)) {
    if (Number.isFinite(srcH_in)) {
      H_out = Math.max(0, srcH_in - H_mi);
      P_out = H_out / 10.197;
    } else if (Number.isFinite(srcP_in)) {
      const H_in_fromP = srcP_in * 10.197;
      H_out = Math.max(0, H_in_fromP - H_mi);
      P_out = H_out / 10.197;
    }
  }

  // 6) ลด jitter และเช็กเปลี่ยนจริงไหม
  const v2 = Number.isFinite(v_ms) ? +v_ms.toFixed(6) : NaN;
  const h2 = Number.isFinite(H_mi) ? +H_mi.toFixed(6) : NaN;
  const k2 = Number.isFinite(K_eff) ? +K_eff : NaN;

  const prev_delta_Hsp = num(n.data?.delta_Hsp, -1);
  const prevCalc = n.data?._calc || {};
  const prevH = num(n.data?.h_pump, NaN);
  const prevP = num(n.data?.pressure_bar ?? n.data?.p_pump, NaN);

  // 7) same (รวม head/pressure ด้วยเพื่อให้ propagate ทำงานสม่ำเสมอ)
  const same =
    Number(n.data?.flow_lph) === flow_lph &&
    prevCalc.K_elbow === k2 &&
    prevCalc.V_elbow === v2 &&
    prevCalc.H_minor_elbow === h2 &&
    prev_delta_Hsp === new_delta_Hsp &&
    ((Number.isFinite(H_out) && Number.isFinite(prevH) && Math.abs(prevH - H_out) <= eps) ||
      (!Number.isFinite(H_out) && !Number.isFinite(prevH))) &&
    ((Number.isFinite(P_out) && Number.isFinite(prevP) && Math.abs(prevP - P_out) <= eps) ||
      (!Number.isFinite(P_out) && !Number.isFinite(prevP)));

  if (same) return n;

  changedAny = true;
  return {
    ...n,
    data: {
      ...n.data,
      flow_lph, // เก็บ Q ไว้บน node เหมือน TeeFlow

      // loss accumulation
      delta_Hsp: new_delta_Hsp,

      // ✅ propagate head/pressure ให้ downstream (pipePVC/gauge) อ่านได้
      h_pump: Number.isFinite(H_out) ? H_out : n.data?.h_pump,
      p_pump: Number.isFinite(P_out) ? P_out : n.data?.p_pump,
      pressure_bar: Number.isFinite(P_out) ? P_out : n.data?.pressure_bar,

      _calc: {
        ...prevCalc,
        flow_lph,
        K_elbow: k2,
        V_elbow: v2,
        H_minor_elbow: h2,

        // (เสริม) debug ได้ง่าย
        H_in: srcH_in,
        H_out,
      },
    },
  };
}




            /* ===== B) TeeFlow: คำนวณ minor loss (Bernoulli) ===== */
            /* ===== TeeFlow: ข้อต่อสามทางไหลตรง (อัปเดตอัตโนมัติเมื่อเพิ่ม/ลบลิงก์ที่ connector) ===== */
            if (String(n?.data?.kind || "").toLowerCase() === "teeflow") {
            // 0) หาอินพุต (ต้นทาง) เพื่อรับ ΔHsp สะสมจาก upstream
            const inEdge = edges.find(
                (e) => e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
            );
            const src = inEdge ? nodesMap.get(inEdge.source) : null;
            const src_delta_Hsp = num(src?.data?.delta_Hsp, 0);
const src_z = num(src?.data?.z, 0);
const z_here = num(n?.data?.z, 0);
const delta_z = z_here - src_z; // + = ยกสูงขึ้น → head เหลือลดลง

            // 1) ตรวจเอาต์พุตจริง: main out + connectors (conn-1)
            const isMainOut = (h) => !h || h === "out";
            const mainOutConnected = edges.some(
                (e) => e.source === n.id && isMainOut(e.sourceHandle)
            );

            const connectorIds = Array.isArray(n.data?.connectors)
                ? n.data.connectors.map(c => c.id)
                : ["conn-1"]; // เผื่อไม่มีรายการคอนเนกเตอร์
            const connectedConnectorIds = new Set(
                edges
                .filter(e => e.source === n.id && connectorIds.includes(e.sourceHandle))
                .map(e => e.sourceHandle)
            );
            const connectorCount = connectedConnectorIds.size;
            const outDegree = connectorCount + (mainOutConnected ? 1 : 0);

            // 2) รวม Q จาก downstream; ถ้าไม่มีเอาต์พุตจริง ให้ Q=0
            let flow_lph = sumDownstreamFlowLph(n, prev, edges);

            // const debugTotal = sumDownstreamFlowLph(n, prev, edges);
            // console.debug("[TEE] outDegree=", outDegree, "Q_downstream=", debugTotal,
            //                 "connectors=", n.data?.connectors);
                            
            if (outDegree === 0) flow_lph = 0;

            // 3) คำนวณ v และ h_minor = K * v^2 / (2g)
            const pipe_mm = num(n.data?.pipe_mm, 32);
            const K_input = num(n.data?.K, 0.6);
            const g = 9.80665;
            const d_m = pipe_mm / 1000;
            const A = d_m > 0 ? (Math.PI * d_m * d_m) / 4 : 0;
            const V = A > 0 ? (Math.max(0, flow_lph) / (1000 * 3600)) / A : 0;
            const h_minor = K_input * (V * V) / (2 * g);

            // 4) ΔHsp สะสม (รับจากต้นทาง + minor loss ของตัวเอง)
            const new_delta_Hsp = src_delta_Hsp + h_minor;


// ✅ เพิ่ม: carry-forward head/pressure ผ่าน TeeFlow (หัก minor loss)
// ✅ propagate head/pressure ผ่าน TeeFlow (หัก minor loss + Δz)
const srcH_in = num(src?.data?.h_pump, NaN); // m
const srcP_in = num(src?.data?.pressure_bar ?? src?.data?.p_pump, NaN); // bar (prefer pressure_bar)

const loss_m = Number.isFinite(h_minor) ? h_minor : 0;

let H_out = NaN;
let P_out = NaN;

if (Number.isFinite(srcH_in)) {
  H_out = Math.max(0, srcH_in - loss_m - delta_z);
  P_out = H_out / 10.197;
} else if (Number.isFinite(srcP_in)) {
  const H_in_fromP = srcP_in * 10.197;
  H_out = Math.max(0, H_in_fromP - loss_m - delta_z);
  P_out = H_out / 10.197;
}



            // 5) เช็กเปลี่ยนจริง (รวม outDegree เพื่อให้การต่อ/ถอดคอนเนกเตอร์ trigger เสมอ)
            const prevCalc = n.data?._calc || {};
            const prev_flow  = num(prevCalc.flow_lph, -1);
            const prev_V     = num(prevCalc.V_teeflow, -1);
            const prev_K     = num(prevCalc.K_teeflow, -1);
            const prev_hm    = num(prevCalc.H_minor_teeflow, -1);
            const prev_delta_Hsp = num(n.data?.delta_Hsp, -1);
            const prev_deg   = num(prevCalc.outDegree, -1);

            const prevH = num(n.data?.h_pump, NaN);
            const prevP = num(n.data?.pressure_bar ?? n.data?.p_pump, NaN);
            const changed =
                Math.abs(prev_flow - flow_lph) > eps ||
                Math.abs(prev_V - V) > eps ||
                Math.abs(prev_K - K_input) > eps ||
                Math.abs(prev_hm - h_minor) > eps ||
                Math.abs(prev_delta_Hsp - new_delta_Hsp) > eps ||
                prev_deg !== outDegree ||
                (Number.isFinite(H_out) && (!Number.isFinite(prevH) || Math.abs(prevH - H_out) > eps)) ||
                (Number.isFinite(P_out) && (!Number.isFinite(prevP) || Math.abs(prevP - P_out) > eps));



            if (!changed) return n;

            changedAny = true;
            return {
              ...n,
              data: {
                ...n.data,
                flow_lph,
                delta_Hsp: new_delta_Hsp,
                H_minor: h_minor,

                // ✅ เพิ่ม: ส่งต่อ head/pressure ให้ downstream (pipePVC / gauge) อ่านได้
                h_pump: Number.isFinite(H_out) ? H_out : n.data?.h_pump,
                p_pump: Number.isFinite(P_out) ? P_out : n.data?.p_pump,
                pressure_bar: Number.isFinite(P_out) ? P_out : n.data?.pressure_bar,

_calc: {
  ...prevCalc,
  flow_lph,
  K_teeflow: K_input,
  V_teeflow: V,
  H_minor_teeflow: h_minor,
  outDegree,

  delta_z,
  z_up: src_z,
  z_here,
  H_loss: loss_m,

  H_in: srcH_in,
  H_out,
},

              },
            };

          }



            /* ===== C) TeeBranch: คำนวณ minor loss (Bernoulli) อ้างอิง TeeFlow ===== */
            if (String(n?.data?.kind || "").toLowerCase() === "teebranch") {
              // หาเส้นที่ "เข้ามา" (target = n.id) ผ่าน handle 'in' หรือไม่ได้ระบุ
              const inEdge = edges.find(e =>
                  e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
              );
              const src = inEdge ? nodesMap.get(inEdge.source) : null;

              const src_delta_Hsp = num(src?.data?.delta_Hsp, 0); // delta_Hsp ของโหนดอินพุท
              const src_z = num(src?.data?.z, 0);
              const z_here = num(n?.data?.z, 0);
              const delta_z = z_here - src_z; // + = ยกสูงขึ้น → head เหลือลดลง


            // 0) รวม Q แบบเดียวกับ TeeFlow (ถ้าไม่มี downstream ให้ fallback ที่ data.flow_lph)
            let flow_lph = sumDownstreamFlowLph(n, prev, edges);
            if (!Number.isFinite(flow_lph) || flow_lph <= 0) {
                flow_lph = num(n.data?.flow_lph, 0);
            }

            const pipe_mm = num(n.data?.pipe_mm, 32);

            // ค่า K ของ Tee (branch) ปกติสูงกว่า flow-thru; เปิดให้กำหนดผ่าน data.K
            // ตั้งค่าเริ่มต้นแบบ conservative = 1.20 (แก้ได้ใน properties)
            const K_input = num(n.data?.K, 1.20);

            // 1) คำนวณ V และ h_minor = K * V^2 / (2g) (ยึดสไตล์ TeeFlow/Elbow)
            const g   = 9.80665;
            const d_m = pipe_mm / 1000;
            const A   = d_m > 0 ? Math.PI * (d_m * d_m) / 4 : 0;
            const V   = (A > 0 ? (Math.max(0, flow_lph) / (1000 * 3600)) / A : 0);
            const h_minor = K_input * (V * V) / (2 * g);
            // 4.1) ΔHsp สะสม
            const new_delta_Hsp = num((h_minor + src_delta_Hsp),0);


// ✅ เพิ่ม: carry-forward head/pressure ผ่าน TeeBranch (หัก minor loss)
// พยายามอ่าน head/pressure จาก src เพื่อส่งต่อให้ downstream
// ✅ propagate head/pressure ผ่าน TeeBranch (หัก minor loss + Δz)
// ✅ propagate head/pressure ผ่าน TeeBranch (หัก minor loss + Δz)
const srcH_in = num(src?.data?.h_pump, NaN); // m
const srcP_in = num(src?.data?.pressure_bar ?? src?.data?.p_pump, NaN); // bar (prefer pressure_bar)

const loss_m = Number.isFinite(h_minor) ? h_minor : 0;

let H_out = NaN;
let P_out = NaN;

if (Number.isFinite(srcH_in)) {
  H_out = Math.max(0, srcH_in - loss_m - delta_z);
  P_out = H_out / 10.197;
} else if (Number.isFinite(srcP_in)) {
  const H_in_fromP = srcP_in * 10.197;
  H_out = Math.max(0, H_in_fromP - loss_m - delta_z);
  P_out = H_out / 10.197;
}


            // 2) เงื่อนไข changed ใช้ค่า default เป็นตัวเลข (ไม่ใช่ NaN) เพื่อกระตุ้นการอัปเดตครั้งแรก
            const prev_flow = num(n.data?._calc?.flow_lph, -1);
            const prev_V    = num(n.data?._calc?.V_teebranch, -1);
            const prev_K    = num(n.data?._calc?.K_teebranch, -1);
            const prev_hm   = num(n.data?._calc?.H_minor_teebranch, -1);
            // const prev_delta_Hsp  = num(n.data?.delta_Hsp, -1);
            const prev_delta_Hsp = num(n.data?.delta_Hsp, -1);

// ✅ เพิ่ม: ตรวจ head/pressure เปลี่ยนด้วย
const prevH = num(n.data?.h_pump, NaN);
const prevP = num(n.data?.pressure_bar ?? n.data?.p_pump, NaN);

const changed =
    Math.abs(prev_flow - flow_lph) > eps ||
    Math.abs(prev_V - V) > eps ||
    Math.abs(prev_K - K_input) > eps ||
    Math.abs(prev_delta_Hsp - new_delta_Hsp) > eps ||
    Math.abs(prev_hm - h_minor) > eps ||
    (Number.isFinite(H_out) && (!Number.isFinite(prevH) || Math.abs(prevH - H_out) > eps)) ||
    (Number.isFinite(P_out) && (!Number.isFinite(prevP) || Math.abs(prevP - P_out) > eps));

            if (!changed) return n;

changedAny = true;
return {
  ...n,
  data: {
    ...n.data,

    // เดิมของคุณ
    delta_Hsp: new_delta_Hsp,

    // ✅ เพิ่ม: ส่งต่อ head/pressure ให้ downstream อ่านได้ (pipePVC/gauge)
    h_pump: Number.isFinite(H_out) ? H_out : n.data?.h_pump,
    p_pump: Number.isFinite(P_out) ? P_out : n.data?.p_pump,
    pressure_bar: Number.isFinite(P_out) ? P_out : n.data?.pressure_bar,

_calc: {
  ...(n.data?._calc || {}),
  flow_lph: flow_lph,
  K_teebranch: K_input,
  V_teebranch: V,
  H_minor_teebranch: h_minor,

  delta_z,
  z_up: src_z,
  z_here,
  H_loss: loss_m,

  H_in: srcH_in,
  H_out: H_out,
},

  },
};

            }

            // within setNodes(...) -> prev.map(n => { ... })
if (n?.data?.kind?.toLowerCase() === "four-way") {
  // 0) หา upstream (เส้นเข้า)
  const inEdge = edges.find(
    (e) => e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
  );
  const src = inEdge ? nodesMap.get(inEdge.source) : null;

  // สะสม delta_Hsp จาก upstream
  const src_delta_Hsp = num(src?.data?.delta_Hsp, 0);
  const src_z = num(src?.data?.z, 0);
  const z_here = num(n?.data?.z, 0);
  const delta_z = z_here - src_z; // + = ยกสูงขึ้น → head เหลือลดลง

  // 1) รวม Q จาก downstream (ให้พฤติกรรมเหมือนท่อ/TeeFlow)
  const total_flow_lph = sumDownstreamFlowLph(n, prev, edges);
  const flow_lph = Number.isFinite(total_flow_lph) ? total_flow_lph : 0;

  // 2) พารามิเตอร์
  const pipe_mm = Number(n.data?.pipe_mm ?? 32);
  const K_input = Number(n.data?.K);
  const K_eff = Number.isFinite(K_input) ? K_input : 1.5; // default

  // 3) คำนวณ v และ H_mi (minor loss)
  const v_ms = velocityFromFlowLphAndD(flow_lph, pipe_mm); // m/s
  const G = 9.80665;
  const H_mi = Number.isFinite(v_ms) ? (K_eff * v_ms * v_ms) / (2 * G) : NaN;

  // 4) ΔHsp สะสม (ต้อง “เขียนกลับ” เหมือน fitting อื่น ๆ)
  const new_delta_Hsp = (Number.isFinite(H_mi) ? H_mi : 0) + src_delta_Hsp;

  // 5) ✅ propagate head/pressure ผ่าน Four-way (หัก minor loss)
  const srcH_in = num(src?.data?.h_pump, NaN); // m.wc
  const srcP_in = num(src?.data?.pressure_bar ?? src?.data?.p_pump, NaN); // bar (prefer pressure_bar)

let H_out = NaN;
let P_out = NaN;

const loss_m = Number.isFinite(H_mi) ? H_mi : 0;

if (Number.isFinite(srcH_in)) {
  H_out = Math.max(0, srcH_in - loss_m - delta_z);
  P_out = H_out / 10.197;
} else if (Number.isFinite(srcP_in)) {
  const H_in_fromP = srcP_in * 10.197;
  H_out = Math.max(0, H_in_fromP - loss_m - delta_z);
  P_out = H_out / 10.197;
}

  // 6) ลด jitter + กันลูป
  const v2 = Number.isFinite(v_ms) ? +v_ms.toFixed(6) : NaN;
  const h2 = Number.isFinite(H_mi) ? +H_mi.toFixed(6) : NaN;
  const k2 = Number.isFinite(K_eff) ? +K_eff : NaN;

  const prevCalc = n.data?._calc || {};
  const prev_delta = num(n.data?.delta_Hsp, -1);
  const prevH = num(n.data?.h_pump, NaN);
  const prevP = num(n.data?.pressure_bar ?? n.data?.p_pump, NaN);

  const same =
    Number(n.data?.flow_lph) === flow_lph &&
    prevCalc.K_fourway === k2 &&
    prevCalc.V_fourway === v2 &&
    prevCalc.H_minor_fourway === h2 &&
    prev_delta === new_delta_Hsp &&
    ((Number.isFinite(H_out) && Number.isFinite(prevH) && Math.abs(prevH - H_out) <= eps) ||
      (!Number.isFinite(H_out) && !Number.isFinite(prevH))) &&
    ((Number.isFinite(P_out) && Number.isFinite(prevP) && Math.abs(prevP - P_out) <= eps) ||
      (!Number.isFinite(P_out) && !Number.isFinite(prevP)));

  if (same) return n;

  changedAny = true;
  return {
    ...n,
    data: {
      ...n.data,
      flow_lph,
      delta_Hsp: new_delta_Hsp,

      // ✅ ส่งต่อ head/pressure ให้ downstream (pipePVC/gauge) อ่านได้
      h_pump: Number.isFinite(H_out) ? H_out : n.data?.h_pump,
      p_pump: Number.isFinite(P_out) ? P_out : n.data?.p_pump,
      pressure_bar: Number.isFinite(P_out) ? P_out : n.data?.pressure_bar,

      _calc: {
        ...prevCalc,
        flow_lph,
        K_fourway: k2,
        V_fourway: v2,
        H_minor_fourway: h2,

        // (เสริม) debug
        H_in: srcH_in,
        H_out,
        delta_z,
z_up: src_z,
z_here,
H_loss: loss_m,

      },
    },
  };
}


// === Valve Node (FIX: propagate head/pressure + accumulate delta_Hsp) ===

if ((n?.data?.kind ?? "").toLowerCase().trim() === "valve") {
  // 0) หา upstream (เส้นเข้า)
  const inEdge = edges.find(
    (e) => e.target === n.id && (e.targetHandle === "in" || !e.targetHandle)
  );
  const src = inEdge ? nodesMap.get(inEdge.source) : null;

  const src_delta_Hsp = num(src?.data?.delta_Hsp, 0);
const src_z = num(src?.data?.z, 0);
const z_here = num(n?.data?.z, 0);
const delta_z = z_here - src_z;

  // 1) รวม Q จาก downstream (ใช้ฟังก์ชันเดียวกับ TeeFlow/TeeBranch)
  const flow_lph_raw = sumDownstreamFlowLph(n, prev, edges);
  const flow_lph = Number.isFinite(flow_lph_raw) ? flow_lph_raw : 0;

  // 2) พารามิเตอร์
  const pipe_mm = Number(n.data?.pipe_mm ?? 32);
  const type = String(n.data?.valve_type ?? "ball_valve").trim();

  // K จาก data.K ถ้าผู้ใช้กรอกไว้; ไม่งั้นดึงจากค่าเริ่มต้นตามชนิดวาล์ว
  const K_in =
    Number.isFinite(+n.data?.K)
      ? +n.data.K
      : (getValveDefaults ? getValveDefaults(type)?.K : 0.3);

  // กัน loop ถ้าอินพุตยังไม่พร้อม
  if (!Number.isFinite(flow_lph) || !Number.isFinite(pipe_mm) || pipe_mm <= 0) {
    return n;
  }

  // 3) คำนวณความเร็ว และ h_minor แบบ Bernoulli
  const v_ms = velocityFromFlowLphAndD(flow_lph, pipe_mm); // m/s
  const g = 9.80665;
  const H_mi = Number.isFinite(v_ms) ? (K_in * v_ms * v_ms) / (2 * g) : NaN;

  // 3.1) ΔHsp สะสม
  const new_delta_Hsp = (Number.isFinite(H_mi) ? H_mi : 0) + src_delta_Hsp;

  // 4) ✅ propagate head/pressure ผ่าน Valve (หัก minor loss)
  const srcH_in = num(src?.data?.h_pump, NaN); // m.wc
  const srcP_in = num(src?.data?.pressure_bar ?? src?.data?.p_pump, NaN); // bar (prefer pressure_bar)

let H_out = NaN;
let P_out = NaN;

const loss_m = Number.isFinite(H_mi) ? H_mi : 0;

if (Number.isFinite(srcH_in)) {
  H_out = Math.max(0, srcH_in - loss_m - delta_z);
  P_out = H_out / 10.197;
} else if (Number.isFinite(srcP_in)) {
  const H_in_fromP = srcP_in * 10.197;
  H_out = Math.max(0, H_in_fromP - loss_m - delta_z);
  P_out = H_out / 10.197;
}


  // 5) ลด jitter + กันลูปอัปเดต
  const v2 = Number.isFinite(v_ms) ? +v_ms.toFixed(6) : NaN;
  const h2 = Number.isFinite(H_mi) ? +H_mi.toFixed(6) : NaN;
  const k2 = Number.isFinite(K_in) ? +(+K_in).toFixed(4) : NaN;

  const prevCalc = n.data?._calc || {};
  const prev_delta = num(n.data?.delta_Hsp, -1);
  const prevH = num(n.data?.h_pump, NaN);
  const prevP = num(n.data?.pressure_bar ?? n.data?.p_pump, NaN);

  const same =
    prevCalc.flow_lph === flow_lph &&
    prevCalc.K_valve === k2 &&
    prevCalc.V_valve === v2 &&
    prevCalc.H_minor_valve === h2 &&
    prev_delta === new_delta_Hsp &&
    ((Number.isFinite(H_out) && Number.isFinite(prevH) && Math.abs(prevH - H_out) <= eps) ||
      (!Number.isFinite(H_out) && !Number.isFinite(prevH))) &&
    ((Number.isFinite(P_out) && Number.isFinite(prevP) && Math.abs(prevP - P_out) <= eps) ||
      (!Number.isFinite(P_out) && !Number.isFinite(prevP)));

  if (same) return n;

  // 6) เขียนผลกลับไปที่ node (สำคัญ: delta_Hsp + head/pressure ต้องถูกส่งต่อ)
  changedAny = true;
  return {
    ...n,
    data: {
      ...n.data,
      flow_lph,
      delta_Hsp: new_delta_Hsp,

      // ✅ ส่งต่อ head/pressure ให้ downstream (pipePVC/gauge) อ่านได้
      h_pump: Number.isFinite(H_out) ? H_out : n.data?.h_pump,
      p_pump: Number.isFinite(P_out) ? P_out : n.data?.p_pump,
      pressure_bar: Number.isFinite(P_out) ? P_out : n.data?.pressure_bar,

      _calc: {
        ...prevCalc,
        flow_lph,
        K_valve: k2,
        V_valve: v2,
        H_minor_valve: h2,

        // (เสริม) debug
        H_in: srcH_in,
        H_out,
        delta_z,
z_up: src_z,
z_here,
H_loss: loss_m,

      },
    },
  };
}




            return n;
        });

        return changedAny ? next : prev;
        });
    }, [nodes, edges, setNodes]);


    useEffect(() => {
    setNodes(prev => {
        let changed = false;

        const next = prev.map(n => {
        const kind = String(n?.data?.kind || n?.type || "").toLowerCase();

        // ----- TeeFlow: ต้องมี connector ด้านบน id = "conn-1"
        if (kind === "teeflow") {
            const connectors = Array.isArray(n.data?.connectors) ? [...n.data.connectors] : [];
            const ids = new Set(connectors.map(c => c?.id));
            if (!ids.has("conn-1")) {
            connectors.push({ id: "conn-1" });
            changed = true;
            return { ...n, data: { ...n.data, connectors } };
            }
            return n;
        }

        // ----- TeeBranch / Four-Way: ต้องมี connector บน/ล่าง = "conn_top", "conn_bottom"
        if (kind === "teebranch" || kind === "four-way") {
            const connectors = Array.isArray(n.data?.connectors) ? [...n.data.connectors] : [];
            const ids = new Set(connectors.map(c => c?.id));
            let localChanged = false;

            if (!ids.has("conn_top"))    { connectors.push({ id: "conn_top" });    localChanged = true; }
            if (!ids.has("conn_bottom")) { connectors.push({ id: "conn_bottom" }); localChanged = true; }

            if (localChanged) {
            changed = true;
            return { ...n, data: { ...n.data, connectors } };
            }
            return n;
        }

        // โหนดอื่น ๆ ไม่แตะต้อง
        return n;
        });

        return changed ? next : prev;
    });
    // ✅ สำคัญ: ให้รันทุกครั้งที่ nodes เปลี่ยน (เช่น ลากโหนดใหม่เข้ามา)
    }, [nodes, setNodes]);




  
//   const addLog = (msg) => setDebugLog((logs) => [...logs.slice(-49), `[${new Date().toLocaleTimeString()}] ${msg}`]);
// เก็บเป็นอ็อบเจ็กต์ที่มี timestamp + entry (entry อาจเป็น string หรือ object)
 // เก็บเป็นอ็อบเจ็กต์ (entry อาจเป็น string หรือ object) พร้อม timestamp

    // const onPipeLabelClick = useCallback((nodeId) => {
    //   setPipeChartId(nodeId);
    // }, []);
    const onPipeLabelClick = useCallback((nodeId) => {
      setPipeChartId((curr) => (curr === nodeId ? null : nodeId));
    }, []);

const addLog = (entry) => {
  const item = { ts: Date.now(), entry };
  setDebugLog((logs) => [...logs.slice(-49), item]); // ✅ ถูกต้อง: spread logs เดิม
};


const onConnect = useCallback((p) => {
  setEdges((eds) => {
    // หา kind ของ target
    const targetNode = nodes.find((n) => n.id === p.target);
    const targetKind = String(targetNode?.data?.kind || "").toLowerCase();

    // ถ้า target เป็น gauge -> allow only 1 incoming
    if (targetKind === "gauge") {
      const filtered = eds.filter((e) => e.target !== p.target); // ลบ incoming เก่าออกทั้งหมด
      return addEdge(p, filtered);
    }

    return addEdge(p, eds);
  });

  addLog(`Connected ${p.source} → ${p.target}`);
}, [setEdges, nodes]);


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

const makePipePVCData = (base, nodeData) => {
  // base = DEFAULTS.pipePVC
  return {
    ...base,
    ...nodeData,
    kind: "pipePVC",
    connectors: Array.isArray(nodeData?.connectors) ? nodeData.connectors : [],
  };
};


const onDrop = useCallback((ev) => {
  ev.preventDefault();

  const raw = ev.dataTransfer.getData("application/reactflow");
  if (!raw || !rfInstance) return;

  let nodeData = null;
  try {
    nodeData = JSON.parse(raw);
  } catch (err) {
    console.error("[DROP] JSON.parse failed:", err, raw);
    addLog({ tag: "DROP", error: "JSON.parse failed", raw });
    return; // ✅ กันจอขาว
  }

  if (!nodeData?.kind) {
    console.warn("[DROP] invalid payload:", nodeData);
    addLog({ tag: "DROP", error: "invalid payload", nodeData });
    return;
  }

  const pos = rfInstance.screenToFlowPosition({ x: ev.clientX, y: ev.clientY });
  const base = DEFAULTS[nodeData.kind] ?? {};
  const type =
    nodeData.kind === "debug"
      ? "debug"
      : nodeData.kind === "inject"
        ? "inject"
        : "device";

  const newNode = {
    id: `${nodeData.kind}-${crypto.randomUUID().slice(0, 6)}`,
    type,
    position: pos,
    data:
      nodeData.kind === "pipePVC"
        ? makePipePVCData(base, nodeData)
        : {
            ...base,
            ...nodeData,
          },

  };

  setNodes((nds) => nds.concat(newNode));
  addLog(`Added node: ${newNode.id}`);
}, [rfInstance, setNodes, addLog]);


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
    if (!window.confirm(`คุณดับเบิ้ลคลิ๊กเมาส์ คุณต้องการลบโหนด "${name}" ใช่หรือไม่?.`)) {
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


// === Dummy (snapshot all current properties; read-only except label) ===
const makeDummyNode = useCallback((sourceId, offset = { x: 40, y: 40 }) => {
  const src = nodes.find(n => n.id === sourceId);
  if (!src) return;

  const newId = `${(src.data?.kind || 'node')}-dummy-${crypto.randomUUID().slice(0, 6)}`;

  // 1) deep-clone ค่าปัจจุบันทั้งหมดของโหนดแม่ (snapshot)
  const clonedData = JSON.parse(JSON.stringify(src.data || {}));

  // 2) ธงควบคุม dummy + สีของ Dummy Group + ห้าม connectors
  clonedData.__dummy = true;                 // freeze/lock: useEffect จะไม่คำนวณทับ
  clonedData.__paletteGroup = 'dummy';       // บังคับใช้เฉดสี Dummy Group
  clonedData.__noConnectors = true;          // ✅ ห้ามมี connectors/ปุ่ม (+)(-) บนโหนดนี้
  clonedData.connectors = [];                // ✅ ไม่ถ่ายทอด connectors ของแม่มาที่ลูก (ล้างทันที)

  // 3) ปรับ label ให้สื่อว่าเป็นสแน็ปช็อต (ถ้าไม่ต้องการเอาออกได้)
  if (typeof clonedData.label === 'string' && !/\(dummy\)/i.test(clonedData.label)) {
    clonedData.label = `${clonedData.label} (dummy)`;
  }

  const newNode = {
    ...src,
    id: newId,
    position: {
      x: (src.position?.x ?? 0) + (offset?.x ?? 40),
      y: (src.position?.y ?? 0) + (offset?.y ?? 40),
    },
    data: clonedData,
    selected: false,
  };

  // ❗️สำคัญ: "ไม่" คัดลอก/สร้าง edges ใด ๆ ของแม่มาผูกกับลูก
  setNodes(nds => nds.concat(newNode));
  setSelectedId(newId);
}, [nodes, setNodes, setSelectedId]);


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

  const clearLogs = useCallback(() => setDebugLog([]), []);

  const styledEdges = edges.map((e) =>
    e.id === selectedEdge
      ? { ...e, style: { stroke: "#2563eb", strokeWidth: 3 } }
      : { ...e, style: { stroke: "#94a3b8", strokeWidth: 1.5 } }
  );

  // === Trigger wiring: propagate topic/payload to targets ===
 // ==== keep latest nodes/edges in refs, so callbacks can be stable ====
 const nodesRef = useRef(nodes);
 const edgesRef = useRef(edges);
 useEffect(() => { nodesRef.current = nodes; }, [nodes]);
 useEffect(() => { edgesRef.current = edges; }, [edges]);


 // ใช้ refs ดึงค่าปัจจุบัน -> callback ไม่มี dependencies (identity คงตัว)
 const onInjectTrigger = useCallback((nodeId, topic, payload) => {
   setSelectedId(null);
   const at = Date.now();
   const edgesNow = edgesRef.current;
   const nodesNow = nodesRef.current;
   const targetIds = edgesNow.filter(e => e.source === nodeId).map(e => e.target);
   const debugTargets = nodesNow
     .filter(n => targetIds.includes(n.id) && ((n.data?.kind || n.type) === 'debug'))
     .map(n => ({ id: n.id, label: n.data?.label ?? 'Debug', kind: n.data?.kind ?? (n.type || 'debug') }));

   // อัปเดต nodes แบบ "pure" (ไม่มี side-effect ใน updater)
   setNodes(nds => nds.map(n => {
     if (n.id === nodeId) return { ...n, data: { ...n.data, lastSent: { topic, payload, at } } };
     if (targetIds.includes(n.id)) return { ...n, data: { ...n.data, last: { topic, payload, at } } };
     return n;
   }));
   // log เฉพาะ debug node (นอก updater)
   debugTargets.forEach(info => addLog({ node: info, last: { topic, payload, at } }));
 }, []);

// === Add connector handler for pipePVC nodes ===
const onAddConnector = useCallback((nodeId, side = "right", loc = "top") => {
  // side: 'left' | 'right'
  // loc:  'top' | 'bottom'  → ใช้กำหนดตำแหน่งสัมพัทธ์บนแกน Y
  const y = loc === "top" ? 0.2 : 0.8;  // 20% จากบน หรือ 80% (ปรับได้)
  setNodes(nds => nds.map(n => {
    if (n.id !== nodeId) return n;
    const curr = Array.isArray(n.data?.connectors) ? n.data.connectors : [];
    const newId = `${side[0].toUpperCase()}${Math.random().toString(36).slice(-4)}`;
    const next = curr.concat([{ id: newId, side, y }]);
    return { ...n, data: { ...n.data, connectors: next } };
  }));
  addLog(`Added ${side}-${loc} connector on ${nodeId}`);
}, [setNodes]);

// === Add top/bottom connector for pipePVC with left→right progression ===
const onAddConnectorTopBottom = useCallback((nodeId, pos = "top") => {
  setNodes(nds =>
    nds.map(n => {
      if (n.id !== nodeId) return n;

      const list = Array.isArray(n.data?.connectors) ? n.data.connectors : [];
      const sameSide = list.filter(c => c.pos === pos);

      // เคารพลิมิต
      if (sameSide.length >= MAX_CONNECTORS_PER_SIDE) {
        window.alert(`ถึงขีดจำกัด ${MAX_CONNECTORS_PER_SIDE} จุดบนด้าน ${pos} แล้ว`);
        return n;
      }

      // เรียงจากซ้าย→ขวา: เริ่ม 8% ขยับทีละ 9% (10 จุด = ครอบคลุมถึง ~89%)
      const base = 8, step = 9;
      const xPct = Math.min(base + sameSide.length * step, 92);

      const newId = `${pos[0].toUpperCase()}${Math.random().toString(36).slice(-4)}`;
      const next = list.concat([{ id: newId, pos, x: xPct }]);

      return { ...n, data: { ...n.data, connectors: next } };
    })
  );
  addLog?.(`Added ${pos} connector on ${nodeId}`);
}, [setNodes]);



// === Remove last top/bottom connector for pipePVC (undo) ===
const onRemoveConnectorTopBottom = useCallback((nodeId, pos = "top") => {
  const edges = edgesRef.current; // ใช้ค่าปัจจุบันจาก ref ของคุณ

    setNodes(nds => {
      let removedHandleId = null;

      const nextNodes = nds.map(n => {
        if (n.id !== nodeId) return n;

        const list = Array.isArray(n.data?.connectors) ? n.data.connectors : [];
        let removeIdx = -1;
        for (let i = list.length - 1; i >= 0; i--) {
          if (list[i].pos === pos) { removeIdx = i; break; }
        }
        if (removeIdx < 0) return n;

        removedHandleId = list[removeIdx]?.id;

        const hasEdge =
          edges.some(e =>
            (e.source === nodeId && e.sourceHandle === removedHandleId) ||
            (e.target === nodeId && e.targetHandle === removedHandleId)
          );

        if (hasEdge) {
          const ok = window.confirm("คอนเน็กเตอร์นี้มีสายเชื่อมอยู่ ต้องการลบพร้อมตัดการเชื่อมต่อหรือไม่?");
          if (!ok) return n;
        }

        const nextList = list.slice(0, removeIdx).concat(list.slice(removeIdx + 1));
        return { ...n, data: { ...n.data, connectors: nextList } };
      });

      // ถ้าลบ และมีสายผูกอยู่ → ตัดสายที่เกี่ยวข้องทิ้ง
      if (removedHandleId) {
      const filtered = edgesRef.current.filter(e =>
          !(
            (e.source === nodeId && e.sourceHandle === removedHandleId) ||
            (e.target === nodeId && e.targetHandle === removedHandleId)
          )
        );
        setEdges(filtered);
        addLog?.(`Removed last ${pos} connector on ${nodeId}`);
      }

      return nextNodes;
    });
}, [setNodes, setEdges]);


  // attach trigger handler into all inject nodes (so node can call back)
 useEffect(() => {
   // ติดตั้ง handler ให้เฉพาะ inject node ที่ "ยังไม่มี" onTrigger เท่านั้น
   setNodes(nds => {
     let changed = false;
     const next = nds.map(n => {
       if (n.data?.kind === 'inject' && !n.data.onTrigger) {
         changed = true;
         return { ...n, data: { ...n.data, onTrigger: onInjectTrigger } };
       }
       return n;
     });
     return changed ? next : nds;
   });
 }, [nodes.length, setNodes, onInjectTrigger]);

// attach onAddConnector into all pipePVC nodes (if missing)
useEffect(() => {
  setNodes(nds => {
    let changed = false;
    const next = nds.map(n => {
      if (n.data?.kind === 'pipePVC' && !n.data.onAddConnector) {
        changed = true;
        return { ...n, data: { ...n.data, onAddConnector } };
      }
      return n;
    });
    return changed ? next : nds;
  });
}, [nodes.length, setNodes, onAddConnector]);

// attach onAddConnectorTopBottom into all pipePVC nodes (if missing)
useEffect(() => {
  setNodes(nds => {
    let changed = false;
    const next = nds.map(n => {
      if (n.data?.kind === 'pipePVC' && !n.data.onAddConnectorTopBottom) {
        changed = true;
        return { ...n, data: { ...n.data, onAddConnectorTopBottom } };
      }
      return n;
    });
    return changed ? next : nds;
  });
}, [nodes.length, setNodes, onAddConnectorTopBottom]);

useEffect(() => {
  setNodes((nds) => {
    let changedAny = false;
    const next = nds.map((n) => {
      if (n.data?.kind === "pipePVC") {
        const d = { ...n.data };
        let changed = false;

        if (!d.onAddConnectorTopBottom) {
          d.onAddConnectorTopBottom = onAddConnectorTopBottom;
          changed = true;
        }
        if (!d.onRemoveConnectorTopBottom) {
          d.onRemoveConnectorTopBottom = onRemoveConnectorTopBottom;
          changed = true;
        }
        if (!d.onPipeLabelClick) {
          d.onPipeLabelClick = onPipeLabelClick;
          changed = true;
        }

        if (changed) {
          changedAny = true;
          return { ...n, data: d };
        }
      }
      return n;
    });
    return changedAny ? next : nds;
  });
}, [nodes.length, setNodes, onAddConnectorTopBottom, onRemoveConnectorTopBottom, onPipeLabelClick]);


// ✅ sync state ว่า node ไหนควรโชว์กราฟท่อ
useEffect(() => {
  setNodes((prev) =>
    prev.map((n) => {
      if (n.data?.kind !== "pipePVC") return n;

      const show = n.id === pipeChartId;
      if (!!n.data.__showPipeChart === show) return n; // ไม่เปลี่ยนถ้าเหมือนเดิม

      return {
        ...n,
        data: {
          ...n.data,
          __showPipeChart: show,
        },
      };
    })
  );
}, [pipeChartId, setNodes]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedId) || null,
    [nodes, selectedId]
  );
  
  // const nodeTypesMemo = useMemo(() => nodeTypes, []);

  return (
    <div style={{ display: "flex", height: "100vh", background: "#fafafa" }}>
      <Sidebar />
      <div style={{ flex: 1, position: "relative" }}>
{/* ===== Top Toolbar: Save/Load Flow ===== */}
<div style={{
  position: "absolute",
  top: 10,
  left: 10,
  zIndex: 20,
  display: "flex",
  gap: 8,
  padding: 8,
  borderRadius: 10,
  background: "rgba(255,255,255,0.9)",
  border: "1px solid #e5e7eb",
  boxShadow: "0 1px 4px rgba(0,0,0,0.06)",
}}>
  <button
    onClick={(e) => { e.stopPropagation(); exportFlowToJson(); }}
    style={{
      fontSize: 12,
      padding: "6px 10px",
      borderRadius: 8,
      border: "1px solid #a7f3d0",
      background: "#ecfdf5",
      color: "#065f46",
      cursor: "pointer",
      fontWeight: 600,
    }}
    title="Export flow to JSON"
  >
    บันทึกเป็น JSON
  </button>

  <button
    onClick={(e) => { e.stopPropagation(); requestImportJson(); }}
    style={{
      fontSize: 12,
      padding: "6px 10px",
      borderRadius: 8,
      border: "1px solid #93c5fd",
      background: "#eff6ff",
      color: "#1e3a8a",
      cursor: "pointer",
      fontWeight: 600,
    }}
    title="Import JSON to restore flow"
  >
    นำเข้า JSON
  </button>

  {/* hidden file input */}
  <input
    ref={importFileRef}
    type="file"
    accept="application/json,.json"
    style={{ display: "none" }}
    onChange={(e) => {
      const f = e.target.files?.[0];
      // reset value so selecting same file again will trigger change
      e.target.value = "";
      importFlowFromFile(f);
    }}
  />
</div>

<ErrorBoundary>
  <ReactFlowProvider>
    <ReactFlow
      nodes={nodes}
      edges={styledEdges}
      // nodeTypes={nodeTypesMemo}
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
  </ReactFlowProvider>
</ErrorBoundary>


      </div>
      {/* Right column: split vertically into Debug (top) and Properties (bottom) */}
      <div ref={rightColRef} style={{ width: 320, display: 'flex', flexDirection: 'column', borderLeft: '1px solid #e5e7eb', height: '100%' }}>
        <div style={{ flexBasis: `${(split * 100).toFixed(1)}%`, minHeight: 80, overflow: 'hidden' }}>
          <DebugPanel
            debugLog={debugLog}
            onClear={clearLogs}
            prettyJSON={prettyJSON}
            onTogglePretty={() => setPrettyJSON(p => !p)}
          />

        </div>
        <div
          onMouseDown={onSplitMouseDown}
          style={{ height: 6, cursor: 'row-resize', background: '#e5e7eb', borderTop: '1px solid #e5e7eb', borderBottom: '1px solid #e5e7eb' }}
          title="Drag to resize panels"
        />
        <div style={{ flexBasis: `${((1 - split) * 100).toFixed(1)}%`, minHeight: 80, overflow: 'hidden' }}>
          {/* <PropertiesPanel
            node={selectedNode}
            setNodes={setNodes}
            debugLog={debugLog}
            depsForFocus={[nodes, selectedId]}
            duplicateNode={duplicateNode}
          /> */}
          <PropertiesPanel
            node={nodes.find(n => n.id === selectedId)}
            setNodes={setNodes}
            debugLog={debugLog}
            depsForFocus={[selectedId, nodes]}
            duplicateNode={duplicateNode}
            makeDummyNode={makeDummyNode}
          />

        </div>
      </div>
    </div>
  );
}
