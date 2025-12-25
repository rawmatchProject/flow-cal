// src/PipeLossChart.jsx
import React from "react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

function buildProfile(calc, nSamples = 25) {
  if (!calc) return [];

  // ดึงค่าที่เรามีจริงจาก _calc ของ pipePVC
  const L = toNum(calc.L_m);           // ความยาวท่อ (m)
  const hf = toNum(calc.hf_m);         // head-loss ตาม Hazen–Williams (รวมทั้งท่อ)
  const hB = toNum(calc.h_bernoulli);  // Bernoulli minor loss
  const H_total = toNum(calc.H_total ?? (hf + hB));

  if (!Number.isFinite(L) || L <= 0) return [];
  if (!Number.isFinite(H_total)) return [];

  // สมมติให้หัวต้นท่อ = 0 แล้วให้กราฟไหลลงตาม H_total
  // (ถ้าคุณอยากใช้ H0 จริง ภายหลังค่อยเพิ่ม field H_in/H_out ใน _calc)
  const H_in = 0;
  const H_out = -H_total; // ปลายท่อต่ำกว่าต้นท่อด้วย H_total

  const data = [];
  for (let i = 0; i <= nSamples; i++) {
    const x = (L * i) / nSamples;  // ระยะตามแนวท่อ (m)
    const frac = x / L;
    const H = H_in + (H_out - H_in) * frac;  // head ตลอดแนวท่อ (เส้นตรง)
    const P_bar = H / 10.197;               // แปลงเป็น bar (โดยประมาณ)

    data.push({
      x: Number(x.toFixed(1)),      // ระยะ
      H: Number(H.toFixed(3)),      // head (m.wc)
      P: Number(P_bar.toFixed(3)),  // pressure (bar)
    });
  }
  return data;
}

export default function PipeLossChart({ calc }) {
  const data = buildProfile(calc);

  if (!data.length) {
    return (
      <div style={{ fontSize: 12, opacity: 0.7 }}>
        No hydraulic profile data
      </div>
    );
  }

  return (
    <div style={{ width: "100%", height: 160, marginTop: 8 }}>
      <ResponsiveContainer>
        <LineChart data={data} margin={{ top: 10, left: 10, right: 10, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis
            dataKey="x"
            label={{ value: "Distance (m)", position: "insideBottomRight", offset: -5 }}
            tick={{ fontSize: 10 }}
          />
          <YAxis
            yAxisId="left"
            label={{ value: "Head (m.wc)", angle: -90, position: "insideLeft" }}
            tick={{ fontSize: 10 }}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            label={{ value: "Pressure (bar)", angle: 90, position: "insideRight" }}
            tick={{ fontSize: 10 }}
          />

          <Tooltip />
          <Legend wrapperStyle={{ fontSize: 10 }} />

          <Line
            yAxisId="left"
            type="monotone"
            dataKey="H"
            name="Head"
            dot={false}
          />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="P"
            name="Pressure"
            strokeDasharray="4 2"
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
