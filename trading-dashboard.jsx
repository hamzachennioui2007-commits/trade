import { useState, useEffect, useRef, useCallback } from "react";

const ASSETS = {
  "XAU/USD": { type: "gold", basePrice: 2345, volatility: 0.002, color: "#F5A623", icon: "⊕" },
  "BTC/USDT": { type: "crypto", basePrice: 67800, volatility: 0.008, color: "#F7931A", icon: "₿" },
  "ETH/USDT": { type: "crypto", basePrice: 3540, volatility: 0.011, color: "#627EEA", icon: "Ξ" },
  "SOL/USDT": { type: "crypto", basePrice: 178, volatility: 0.015, color: "#9945FF", icon: "◎" },
};

function generateCandles(basePrice, volatility, count = 100) {
  const candles = [];
  let price = basePrice;
  for (let i = 0; i < count; i++) {
    const open = price;
    const change = (Math.random() - 0.49) * volatility * price;
    const close = open + change;
    const high = Math.max(open, close) + Math.random() * volatility * price * 0.4;
    const low = Math.min(open, close) - Math.random() * volatility * price * 0.4;
    candles.push({ open, high, low, close, time: Date.now() - (count - i) * 60000 });
    price = close;
  }
  return candles;
}

function calcEMA(data, period) {
  const k = 2 / (period + 1);
  const ema = [data[0]];
  for (let i = 1; i < data.length; i++) ema.push(data[i] * k + ema[i - 1] * (1 - k));
  return ema;
}

function calcMACD(closes) {
  if (closes.length < 26) return { macd: 0, signal: 0, histogram: 0, histGradientBullish: false };
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const macdLine = ema12.map((v, i) => v - ema26[i]);
  const signalLine = calcEMA(macdLine.slice(-26), 9);
  const last = macdLine[macdLine.length - 1];
  const sig = signalLine[signalLine.length - 1];
  const currentHist = last - sig;
  const prevHist = macdLine[macdLine.length - 2] - signalLine[signalLine.length - 2];
  const histGradientBullish = currentHist > prevHist;
  return { macd: last, signal: sig, histogram: currentHist, histGradientBullish };
}

function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return 50;
  let gains = 0, losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gains += diff; else losses -= diff;
  }
  const rs = gains / (losses || 0.001);
  return 100 - 100 / (1 + rs);
}

function calcBollingerBands(closes, period = 20, stdDev = 2) {
  if (closes.length < period) return { upper: 0, middle: 0, lower: 0 };
  const slice = closes.slice(-period);
  const mean = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / period;
  const std = Math.sqrt(variance);
  return { upper: mean + stdDev * std, middle: mean, lower: mean - stdDev * std };
}

function calcConfidence(asset, candles) {
  const closes = candles.map(c => c.close);
  const current = closes[closes.length - 1];
  const macd = calcMACD(closes);
  const rsi = calcRSI(closes);
  const bb = calcBollingerBands(closes);

  // Layer 1: MACD Momentum — gradient or crossover (0-35 pts)
  const macdScore = macd.histogram > 0 ? 35 : macd.histGradientBullish ? 25 : 0;

  // Layer 2: RSI Exhaustion (0-30 pts)
  const oversold = rsi < 30;
  const nearOversold = rsi < 42;
  const rsiScore = oversold ? 30 : nearOversold ? 15 : 0;

  // Layer 3: Bollinger Band Support Touch (0-35 pts)
  const atLowerBand = current <= bb.lower * 1.003;
  const nearLowerBand = current <= bb.lower * 1.008;
  const bbScore = atLowerBand ? 35 : nearLowerBand ? 20 : 0;

  const total = macdScore + rsiScore + bbScore;

  let signal = "NEUTRAL";
  if (total >= 75) signal = "STRONG BUY";
  else if (total >= 55) signal = "BUY";
  else if (total >= 35) signal = "WATCH";
  else signal = "WAIT";

  // Dynamic SL based on asset class volatility
  const slPercent = asset.type === "gold" ? 0.005 : 0.02;
  const entryPrice = current;
  const sl = current * (1 - slPercent);
  const tp = current + 2 * (current - sl);

  return {
    score: total,
    signal,
    rsi: rsi.toFixed(1),
    macd: macd.histogram.toFixed(4),
    bb,
    entryPrice,
    sl,
    tp,
    currentPrice: current,
    atLowerBand,
    oversold,
    macdBullish: macd.histogram > 0 || macd.histGradientBullish,
    histGradientBullish: macd.histGradientBullish,
  };
}

function calcCorrelation(prices1, prices2) {
  const len = Math.min(prices1.length, prices2.length, 20);
  if (len === 0) return 0;
  const p1 = prices1.slice(-len);
  const p2 = prices2.slice(-len);
  const m1 = p1.reduce((a, b) => a + b, 0) / len;
  const m2 = p2.reduce((a, b) => a + b, 0) / len;
  const num = p1.reduce((a, v, i) => a + (v - m1) * (p2[i] - m2), 0);
  const d1 = Math.sqrt(p1.reduce((a, v) => a + Math.pow(v - m1, 2), 0));
  const d2 = Math.sqrt(p2.reduce((a, v) => a + Math.pow(v - m2, 2), 0));
  return d1 && d2 ? num / (d1 * d2) : 0;
}

function MiniSparkline({ candles, color }) {
  const w = 120, h = 36;
  if (candles.length === 0) return null;
  const closes = candles.slice(-30).map(c => c.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const points = closes.map((v, i) => {
    const x = (i / (closes.length - 1)) * w;
    const y = h - ((v - min) / (max - min || 1)) * h;
    return `${x},${y}`;
  }).join(" ");
  const change = ((closes[closes.length - 1] - closes[0]) / closes[0]) * 100;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <svg width={w} height={h} style={{ overflow: "visible" }}>
        <polyline points={points} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.9" />
      </svg>
      <span style={{ fontSize: 11, color: change >= 0 ? "#22c55e" : "#ef4444", fontFamily: "monospace", minWidth: 42 }}>
        {change >= 0 ? "+" : ""}{change.toFixed(2)}%
      </span>
    </div>
  );
}

function CandleChart({ candles, bb, color }) {
  const w = 280, h = 90;
  if (candles.length < 20) return null;
  const last20 = candles.slice(-20);
  const prices = last20.flatMap(c => [c.high, c.low]);
  const minP = Math.min(...prices, bb.lower * 0.999);
  const maxP = Math.max(...prices, bb.upper * 1.001);
  const range = maxP - minP || 1;
  const toY = v => h - ((v - minP) / range) * h;
  const cw = w / last20.length;

  const bbPts = last20.map((_, i) => {
    const x = (i / (last20.length - 1)) * w;
    const idx = candles.length - 20 + i;
    const closeSlice = candles.slice(Math.max(0, idx - 19), idx + 1).map(c => c.close);
    const bbI = calcBollingerBands(closeSlice);
    return { x, upper: toY(bbI.upper || bb.upper), lower: toY(bbI.lower || bb.lower), mid: toY(bbI.middle || bb.middle) };
  });

  const upperPath = bbPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.upper}`).join(" ");
  const lowerPath = bbPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.lower}`).join(" ");
  const midPath = bbPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.mid}`).join(" ");
  const bandFill = bbPts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.upper}`).join(" ") +
    " " + bbPts.slice().reverse().map((p) => `L${p.x},${p.lower}`).join(" ") + " Z";

  return (
    <svg width="100%" viewBox={`0 0 ${w} ${h}`} style={{ display: "block" }}>
      <path d={bandFill} fill={color} fillOpacity="0.06" />
      <path d={upperPath} stroke={color} strokeWidth="0.6" fill="none" strokeDasharray="2,2" opacity="0.5" />
      <path d={lowerPath} stroke={color} strokeWidth="0.6" fill="none" strokeDasharray="2,2" opacity="0.5" />
      <path d={midPath} stroke={color} strokeWidth="0.5" fill="none" opacity="0.3" />
      {last20.map((c, i) => {
        const x = i * cw + cw / 2;
        const bull = c.close >= c.open;
        const clr = bull ? "#22c55e" : "#ef4444";
        const bodyTop = toY(Math.max(c.open, c.close));
        const bodyBot = toY(Math.min(c.open, c.close));
        const bodyH = Math.max(bodyBot - bodyTop, 1);
        return (
          <g key={i}>
            <line x1={x} y1={toY(c.high)} x2={x} y2={toY(c.low)} stroke={clr} strokeWidth="0.8" opacity="0.7" />
            <rect x={x - cw * 0.3} y={bodyTop} width={cw * 0.6} height={bodyH} fill={clr} rx="0.5" opacity="0.9" />
          </g>
        );
      })}
    </svg>
  );
}

function SignalBadge({ signal }) {
  const styles = {
    "STRONG BUY": { bg: "#052e16", border: "#16a34a", text: "#4ade80" },
    "BUY": { bg: "#052e16", border: "#15803d", text: "#86efac" },
    "WATCH": { bg: "#1c1917", border: "#92400e", text: "#fbbf24" },
    "WAIT": { bg: "#1a1a1a", border: "#374151", text: "#6b7280" },
    "NEUTRAL": { bg: "#1a1a1a", border: "#374151", text: "#6b7280" },
  };
  const s = styles[signal] || styles["NEUTRAL"];
  return (
    <span style={{
      background: s.bg, border: `1px solid ${s.border}`, color: s.text,
      fontSize: 10, fontWeight: 700, letterSpacing: "0.08em",
      padding: "3px 8px", borderRadius: 4, fontFamily: "monospace",
      textTransform: "uppercase"
    }}>{signal}</span>
  );
}

function ScoreRing({ score }) {
  const r = 22, circ = 2 * Math.PI * r;
  const fill = circ * (score / 100);
  const color = score >= 75 ? "#22c55e" : score >= 55 ? "#84cc16" : score >= 35 ? "#f59e0b" : "#6b7280";
  return (
    <svg width={56} height={56} viewBox="0 0 56 56">
      <circle cx={28} cy={28} r={r} fill="none" stroke="#1f2937" strokeWidth={5} />
      <circle cx={28} cy={28} r={r} fill="none" stroke={color} strokeWidth={5}
        strokeDasharray={`${fill} ${circ}`} strokeLinecap="round"
        transform="rotate(-90 28 28)" style={{ transition: "stroke-dasharray 0.6s ease" }} />
      <text x={28} y={32} textAnchor="middle" fill={color} fontSize={13} fontWeight={700} fontFamily="monospace">{score}</text>
    </svg>
  );
}

function CorrelationWidget({ candleData }) {
  const xauCloses = (candleData["XAU/USD"] || []).map(c => c.close);
  const btcCloses = (candleData["BTC/USDT"] || []).map(c => c.close);
  const ethCloses = (candleData["ETH/USDT"] || []).map(c => c.close);
  const solCloses = (candleData["SOL/USDT"] || []).map(c => c.close);

  const xauBtc = calcCorrelation(xauCloses, btcCloses);
  const xauEth = calcCorrelation(xauCloses, ethCloses);
  const xauSol = calcCorrelation(xauCloses, solCloses);

  const corrColor = v => v > 0.3 ? "#22c55e" : v < -0.3 ? "#ef4444" : "#f59e0b";
  const corrLabel = v => v > 0.5 ? "Strong ↑" : v > 0.2 ? "Mild ↑" : v < -0.5 ? "Strong ↓" : v < -0.2 ? "Mild ↓" : "Neutral";

  const Bar = ({ val }) => (
    <div style={{ display: "flex", alignItems: "center", gap: 6, height: 14 }}>
      <div style={{ width: 60, height: 4, background: "#1f2937", borderRadius: 2, position: "relative" }}>
        <div style={{
          position: "absolute", height: "100%", borderRadius: 2,
          background: corrColor(val),
          left: val >= 0 ? "50%" : `${(0.5 + val / 2) * 100}%`,
          width: `${Math.abs(val) / 2 * 100}%`
        }} />
        <div style={{ position: "absolute", left: "50%", top: -2, width: 1, height: 8, background: "#374151" }} />
      </div>
    </div>
  );

  return (
    <div style={{ background: "#0f1117", border: "1px solid #1f2937", borderRadius: 10, padding: "14px 16px" }}>
      <div style={{ fontSize: 10, color: "#6b7280", letterSpacing: "0.1em", marginBottom: 10, fontFamily: "monospace", textTransform: "uppercase" }}>
        Gold ↔ Crypto Correlation (20-period)
      </div>
      {[["XAU/BTC", xauBtc, "#F7931A"], ["XAU/ETH", xauEth, "#627EEA"], ["XAU/SOL", xauSol, "#9945FF"]].map(([label, val, clr]) => (
        <div key={label} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <span style={{ fontSize: 10, color: clr, fontFamily: "monospace", minWidth: 52 }}>{label}</span>
          <Bar val={val} />
          <span style={{ fontSize: 10, color: corrColor(val), fontFamily: "monospace", minWidth: 55 }}>{corrLabel(val)}</span>
          <span style={{ fontSize: 10, color: "#4b5563", fontFamily: "monospace" }}>{val.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}

function RiskRewardCard({ symbol, analysis }) {
  const fmt = (v) => {
    if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 2 });
    return v.toFixed(4);
  };
  const risk = ((analysis.entryPrice - analysis.sl) / analysis.entryPrice * 100).toFixed(2);
  const reward = ((analysis.tp - analysis.entryPrice) / analysis.entryPrice * 100).toFixed(2);
  return (
    <div style={{ background: "#0a0c14", border: "1px solid #1a2035", borderRadius: 8, padding: "10px 12px" }}>
      <div style={{ fontSize: 9, color: "#4b5563", letterSpacing: "0.08em", marginBottom: 8, fontFamily: "monospace", textTransform: "uppercase" }}>Risk / Reward  1:2</div>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
        {[
          { label: "ENTRY", value: fmt(analysis.entryPrice), color: "#93c5fd" },
          { label: "TP +2R", value: fmt(analysis.tp), color: "#4ade80", sub: `+${reward}%` },
          { label: "SL -1R", value: fmt(analysis.sl), color: "#f87171", sub: `-${risk}%` },
        ].map(({ label, value, color, sub }) => (
          <div key={label} style={{ textAlign: "center" }}>
            <div style={{ fontSize: 9, color: "#6b7280", fontFamily: "monospace", marginBottom: 2 }}>{label}</div>
            <div style={{ fontSize: 11, color, fontFamily: "monospace", fontWeight: 700 }}>{value}</div>
            {sub && <div style={{ fontSize: 9, color, opacity: 0.7, fontFamily: "monospace" }}>{sub}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

function AssetCard({ symbol, asset, candles, analysis, isSelected, onClick }) {
  const priceChange = candles.length >= 2
    ? ((candles[candles.length - 1].close - candles[candles.length - 2].close) / candles[candles.length - 2].close * 100)
    : 0;

  return (
    <div onClick={onClick} style={{
      background: isSelected ? "#0d1626" : "#090b10",
      border: `1px solid ${isSelected ? asset.color + "60" : "#1a1f2e"}`,
      borderRadius: 12, padding: 16, cursor: "pointer",
      transition: "all 0.2s", position: "relative", overflow: "hidden"
    }}>
      {isSelected && <div style={{ position: "absolute", top: 0, left: 0, right: 0, height: 2, background: asset.color, opacity: 0.8 }} />}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 18, color: asset.color }}>{asset.icon}</span>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, color: "#e2e8f0", fontFamily: "monospace" }}>{symbol}</div>
            <div style={{ fontSize: 10, color: "#4b5563", fontFamily: "monospace" }}>{asset.type.toUpperCase()}</div>
          </div>
        </div>
        <ScoreRing score={analysis.score} />
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: "#f1f5f9", fontFamily: "monospace" }}>
          ${candles[candles.length - 1]?.close.toLocaleString("en-US", { maximumFractionDigits: 2 })}
        </div>
        <span style={{ fontSize: 11, color: priceChange >= 0 ? "#22c55e" : "#ef4444", fontFamily: "monospace" }}>
          {priceChange >= 0 ? "▲" : "▼"} {Math.abs(priceChange).toFixed(2)}%
        </span>
      </div>

      <CandleChart candles={candles} bb={analysis.bb} color={asset.color} />

      <div style={{ marginTop: 8, marginBottom: 8 }}>
        <MiniSparkline candles={candles} color={asset.color} />
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <SignalBadge signal={analysis.signal} />
        <div style={{ display: "flex", gap: 10 }}>
          {[
            { label: "RSI", value: analysis.rsi, alert: parseFloat(analysis.rsi) < 42 },
            { label: "BB", value: analysis.atLowerBand ? "LOW" : "MID", alert: analysis.atLowerBand },
          ].map(({ label, value, alert }) => (
            <div key={label} style={{ textAlign: "center" }}>
              <div style={{ fontSize: 8, color: "#4b5563", fontFamily: "monospace" }}>{label}</div>
              <div style={{ fontSize: 10, color: alert ? "#fbbf24" : "#6b7280", fontFamily: "monospace", fontWeight: 700 }}>{value}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function IndicatorRow({ label, value, positive, neutral, warn }) {
  const color = warn ? "#fbbf24" : positive ? "#22c55e" : neutral ? "#94a3b8" : "#ef4444";
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: "1px solid #0f1117" }}>
      <span style={{ fontSize: 11, color: "#6b7280", fontFamily: "monospace" }}>{label}</span>
      <span style={{ fontSize: 11, color, fontFamily: "monospace", fontWeight: 600 }}>{value}</span>
    </div>
  );
}

function AlertBell({ active }) {
  return (
    <div style={{
      width: 28, height: 28, borderRadius: "50%",
      background: active ? "#052e16" : "#111827",
      border: `1px solid ${active ? "#16a34a" : "#1f2937"}`,
      display: "flex", alignItems: "center", justifyContent: "center"
    }}>
      <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke={active ? "#4ade80" : "#4b5563"} strokeWidth={2}>
        <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
    </div>
  );
}

export default function TradingDashboard() {
  const [candleData, setCandleData] = useState({});
  const [analyses, setAnalyses] = useState({});
  const [selected, setSelected] = useState("BTC/USDT");
  const [alerts, setAlerts] = useState([]);
  const [tick, setTick] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const audioCtxRef = useRef(null);
  const prevSignals = useRef({});

  const playPing = useCallback(() => {
    if (!soundEnabled) return;
    try {
      if (!audioCtxRef.current) audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)();
      const ctx = audioCtxRef.current;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.setValueAtTime(880, ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(1320, ctx.currentTime + 0.1);
      g.gain.setValueAtTime(0.3, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
      o.start(ctx.currentTime); o.stop(ctx.currentTime + 0.6);
    } catch (e) {}
  }, [soundEnabled]);

  useEffect(() => {
    const initial = {};
    Object.entries(ASSETS).forEach(([sym, asset]) => {
      initial[sym] = generateCandles(asset.basePrice, asset.volatility, 100);
    });
    setCandleData(initial);
  }, []);

  useEffect(() => {
    if (Object.keys(candleData).length === 0) return;
    const newAnalyses = {};
    Object.entries(ASSETS).forEach(([sym, asset]) => {
      if (candleData[sym]) newAnalyses[sym] = calcConfidence(asset, candleData[sym]);
    });
    setAnalyses(newAnalyses);

    Object.entries(newAnalyses).forEach(([sym, a]) => {
      if (a.signal === "STRONG BUY" && prevSignals.current[sym] !== "STRONG BUY") {
        playPing();
        setAlerts(prev => [{
          id: Date.now() + sym, sym, price: a.currentPrice.toFixed(2), score: a.score,
          time: new Date().toLocaleTimeString()
        }, ...prev.slice(0, 4)]);
      }
      prevSignals.current[sym] = a.signal;
    });
  }, [candleData, playPing]);

  useEffect(() => {
    const interval = setInterval(() => {
      setCandleData(prev => {
        const next = { ...prev };
        Object.entries(ASSETS).forEach(([sym, asset]) => {
          if (!prev[sym]) return;
          const last = prev[sym][prev[sym].length - 1];
          const change = (Math.random() - 0.49) * asset.volatility * last.close;
          const open = last.close;
          const close = open + change;
          const high = Math.max(open, close) + Math.random() * asset.volatility * open * 0.3;
          const low = Math.min(open, close) - Math.random() * asset.volatility * open * 0.3;
          const newCandle = { open, high, low, close, time: Date.now() };
          next[sym] = [...prev[sym].slice(-99), newCandle];
        });
        return next;
      });
      setTick(t => t + 1);
    }, 2000);
    return () => clearInterval(interval);
  }, []);

  const sel = analyses[selected];
  const selAsset = ASSETS[selected];
  const selCandles = candleData[selected] || [];

  return (
    <div style={{
      background: "#060810", minHeight: "100vh", color: "#e2e8f0",
      fontFamily: "'JetBrains Mono', 'Fira Code', 'Courier New', monospace",
      padding: "0"
    }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;700&display=swap');
        @keyframes ring { 0%,100%{transform:rotate(0)} 20%{transform:rotate(15deg)} 40%{transform:rotate(-15deg)} 60%{transform:rotate(8deg)} 80%{transform:rotate(-8deg)} }
        @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.4} }
        @keyframes slideIn { from{transform:translateX(20px);opacity:0} to{transform:translateX(0);opacity:1} }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: #0a0c14; }
        ::-webkit-scrollbar-thumb { background: #1f2937; border-radius: 2px; }
      `}</style>

      <div style={{
        borderBottom: "1px solid #111827", padding: "10px 20px",
        display: "flex", alignItems: "center", justifyContent: "space-between",
        background: "#07090f"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 8, height: 8, borderRadius: "50%", background: "#22c55e", animation: "pulse 2s infinite" }} />
          <span style={{ fontSize: 13, fontWeight: 700, color: "#f1f5f9", letterSpacing: "0.15em" }}>NEXUS SIGNAL</span>
          <span style={{ fontSize: 9, color: "#374151", letterSpacing: "0.1em" }}>XAU • BTC • ETH • SOL</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontSize: 9, color: "#374151", fontFamily: "monospace" }}>TICK #{tick.toString().padStart(4, "0")}</span>
          <button onClick={() => setSoundEnabled(s => !s)} style={{ background: "none", border: "none", cursor: "pointer", padding: 0 }} title={soundEnabled ? "Mute alerts" : "Enable alerts"}>
            <AlertBell active={soundEnabled} />
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 340px", gap: 0, height: "calc(100vh - 48px)" }}>
        <div style={{ padding: 16, overflowY: "auto" }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 12, marginBottom: 14 }}>
            {Object.entries(ASSETS).map(([sym, asset]) => (
              <AssetCard
                key={sym} symbol={sym} asset={asset}
                candles={candleData[sym] || []}
                analysis={analyses[sym] || { score: 0, signal: "WAIT", rsi: 50, bb: {}, atLowerBand: false, macdBullish: false }}
                isSelected={selected === sym}
                onClick={() => setSelected(sym)}
              />
            ))}
          </div>

          <CorrelationWidget candleData={candleData} />

          {alerts.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div style={{ fontSize: 9, color: "#4b5563", letterSpacing: "0.1em", marginBottom: 8, textTransform: "uppercase" }}>Recent Strong Buy Alerts</div>
              {alerts.map(alert => (
                <div key={alert.id} style={{
                  display: "flex", alignItems: "center", gap: 10,
                  background: "#052e16", border: "1px solid #166534",
                  borderRadius: 6, padding: "6px 10px", marginBottom: 4,
                  animation: "slideIn 0.3s ease"
                }}>
                  <div style={{ width: 6, height: 6, borderRadius: "50%", background: "#22c55e", flexShrink: 0 }} />
                  <span style={{ fontSize: 10, color: "#4ade80", fontWeight: 700 }}>{alert.sym}</span>
                  <span style={{ fontSize: 10, color: "#86efac" }}>${parseFloat(alert.price).toLocaleString()}</span>
                  <span style={{ fontSize: 10, color: "#16a34a" }}>Score: {alert.score}</span>
                  <span style={{ fontSize: 9, color: "#166534", marginLeft: "auto" }}>{alert.time}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ borderLeft: "1px solid #111827", padding: 16, overflowY: "auto", background: "#07090f" }}>
          {sel && selCandles.length > 0 ? (
            <>
              <div style={{ marginBottom: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                  <span style={{ fontSize: 15, fontWeight: 700, color: selAsset.color }}>{selected}</span>
                  <SignalBadge signal={sel.signal} />
                </div>
                <div style={{ fontSize: 22, fontWeight: 700, color: "#f8fafc", fontFamily: "monospace" }}>
                  ${selCandles[selCandles.length - 1]?.close.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                </div>
              </div>

              <div style={{ background: "#0a0c14", border: "1px solid #111827", borderRadius: 10, padding: "12px 14px", marginBottom: 12 }}>
                <div style={{ fontSize: 9, color: "#4b5563", letterSpacing: "0.1em", marginBottom: 10, textTransform: "uppercase" }}>Confidence Score Breakdown</div>
                <div style={{ display: "flex", justifyContent: "center", marginBottom: 12 }}>
                  <ScoreRing score={sel.score} />
                </div>

                <div style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span style={{ fontSize: 9, color: "#4b5563" }}>Confidence</span>
                    <span style={{ fontSize: 9, color: "#6b7280" }}>{sel.score}/100</span>
                  </div>
                  <div style={{ height: 4, background: "#111827", borderRadius: 2, overflow: "hidden" }}>
                    <div style={{
                      height: "100%", borderRadius: 2,
                      background: sel.score >= 75 ? "#22c55e" : sel.score >= 55 ? "#84cc16" : sel.score >= 35 ? "#f59e0b" : "#6b7280",
                      width: `${sel.score}%`, transition: "width 0.5s ease"
                    }} />
                  </div>
                </div>

                {[
                  { label: "Layer 1 — MACD Momentum (Gradient)", ok: sel.macdBullish, value: sel.macdBullish ? (sel.histGradientBullish ? "Gradient ↑" : "Bullish Cross") : "Bearish", max: 35 },
                  { label: "Layer 2 — RSI Exhaustion", ok: parseFloat(sel.rsi) < 42, value: `RSI ${sel.rsi}${parseFloat(sel.rsi) < 30 ? " ← Oversold" : parseFloat(sel.rsi) < 42 ? " ← Near OS" : ""}`, max: 30 },
                  { label: "Layer 3 — BB Lower Band Touch", ok: sel.atLowerBand, value: sel.atLowerBand ? "✓ TOUCHED" : "No Touch", max: 35 },
                ].map(({ label, ok, value }) => (
                  <div key={label} style={{ marginBottom: 8 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
                      <span style={{ fontSize: 9, color: "#4b5563" }}>{label}</span>
                      <span style={{ fontSize: 9, color: ok ? "#22c55e" : "#4b5563" }}>{value}</span>
                    </div>
                    <div style={{ height: 3, background: "#0f1117", borderRadius: 2 }}>
                      <div style={{ height: "100%", borderRadius: 2, background: ok ? "#22c55e" : "#374151", width: ok ? "100%" : "20%", transition: "width 0.5s" }} />
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ background: "#0a0c14", border: "1px solid #111827", borderRadius: 10, padding: "12px 14px", marginBottom: 12 }}>
                <div style={{ fontSize: 9, color: "#4b5563", letterSpacing: "0.1em", marginBottom: 8, textTransform: "uppercase" }}>Technical Indicators</div>
                <IndicatorRow label="RSI (14)" value={`${sel.rsi}  ${parseFloat(sel.rsi) < 30 ? "← Oversold" : parseFloat(sel.rsi) > 70 ? "← Overbought" : "← Neutral"}`}
                  positive={parseFloat(sel.rsi) < 30} warn={parseFloat(sel.rsi) < 42 && parseFloat(sel.rsi) >= 30} neutral={parseFloat(sel.rsi) >= 42 && parseFloat(sel.rsi) <= 60} />
                <IndicatorRow label="MACD Hist" value={sel.macd} positive={parseFloat(sel.macd) > 0} neutral={parseFloat(sel.macd) === 0} />
                <IndicatorRow label="BB Lower" value={`$${sel.bb.lower?.toLocaleString("en-US", { maximumFractionDigits: 2 })}`} neutral={true} />
                <IndicatorRow label="BB Upper" value={`$${sel.bb.upper?.toLocaleString("en-US", { maximumFractionDigits: 2 })}`} neutral={true} />
                <IndicatorRow label="Price @ Lower Band" value={sel.atLowerBand ? "YES ← KEY LEVEL" : "NO"} positive={sel.atLowerBand} neutral={!sel.atLowerBand} warn={sel.atLowerBand} />
                <IndicatorRow label="SL Distance" value={selAsset.type === "gold" ? "0.5% (Gold)" : "2.0% (Crypto)"} neutral={true} />
              </div>

              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 9, color: "#4b5563", letterSpacing: "0.1em", marginBottom: 8, textTransform: "uppercase" }}>Risk / Reward Calculator</div>
                <RiskRewardCard symbol={selected} analysis={sel} assetColor={selAsset.color} />
              </div>

              <div style={{ background: "#0a0c14", border: "1px solid #111827", borderRadius: 10, padding: "12px 14px" }}>
                <div style={{ fontSize: 9, color: "#4b5563", letterSpacing: "0.1em", marginBottom: 8, textTransform: "uppercase" }}>Signal Thresholds</div>
                {[
                  { label: "STRONG BUY", range: "75-100", color: "#22c55e" },
                  { label: "BUY", range: "55-74", color: "#86efac" },
                  { label: "WATCH", range: "35-54", color: "#fbbf24" },
                  { label: "WAIT", range: "0-34", color: "#6b7280" },
                ].map(({ label, range, color }) => (
                  <div key={label} style={{ display: "flex", justifyContent: "space-between", padding: "4px 0", borderBottom: "1px solid #0f1117" }}>
                    <span style={{ fontSize: 10, color, fontWeight: 600 }}>{label}</span>
                    <span style={{ fontSize: 10, color: "#374151" }}>Score {range}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "#374151", fontSize: 12 }}>
              Loading market data...
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
