/* ══════════════════════════════════════════════
   Respiratory Rate Monitor – Application Logic
   ══════════════════════════════════════════════
   Field 1 → Respiration Rate (breaths/min)
   Field 2 → Respiratory Quality / Status
   ══════════════════════════════════════════════ */

(() => {
  "use strict";

  // ── DOM ──
  const $ = (s) => document.querySelector(s);
  const form       = $("#connect-form");
  const channelIn  = $("#channel-id");
  const apiKeyIn   = $("#api-key");
  const numResults = $("#num-results");
  const statusPill = $("#status-pill");

  const heroSection   = $("#hero-section");
  const statsSection  = $("#stats-section");
  const chartsSection = $("#charts-section");
  const tableSection  = $("#table-section");
  const exportBtn     = $("#export-csv-btn");

  // ── State ──
  let channelId   = "";
  let readApiKey  = "";
  let results     = 100;
  let refreshTimer = null;
  let feedData    = [];
  let chartRR      = null;
  let chartStatus  = null;
  let chartDist    = null;

  const REFRESH = 15_000;
  const ARC_LENGTH = 251.3;   // length of the SVG arc path
  const RR_MAX = 50;          // max on the gauge

  // ── Respiratory Rate Zones ──
  // Clinical normal adult resting: 12–20 bpm
  function rrZone(rate) {
    if (rate == null || isNaN(rate)) return { label: "Unknown", cls: "low",    color: "#7a809a", desc: "No data" };
    if (rate < 12)  return { label: "Low",      cls: "low",    color: "#74b9ff", desc: "Below normal – bradypnea" };
    if (rate <= 20) return { label: "Normal",   cls: "normal", color: "#00b894", desc: "Healthy resting range" };
    if (rate <= 25) return { label: "Elevated", cls: "high",   color: "#e17055", desc: "Mildly elevated – monitor" };
    return               { label: "High",     cls: "danger", color: "#d63031", desc: "Tachypnea – seek attention" };
  }

  // ── Helpers ──
  function setStatus(t, c) { statusPill.textContent = t; statusPill.className = `pill ${c}`; }

  function timeAgo(d) {
    const s = (Date.now() - new Date(d).getTime()) / 1000;
    if (s < 60)    return `${Math.round(s)}s ago`;
    if (s < 3600)  return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  }

  function niceDateTime(d) {
    return new Date(d).toLocaleString(undefined, {
      month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
  }

  function avg(arr) { return arr.reduce((a, b) => a + b, 0) / arr.length; }
  function stdDev(arr) {
    const m = avg(arr);
    return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length);
  }

  // ── API ──
  async function fetchData() {
    let url = `https://api.thingspeak.com/channels/${channelId}/feeds.json?results=${results}`;
    if (readApiKey) url += `&api_key=${readApiKey}`;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // ── Render: Hero Cards ──
  function renderHero(feeds) {
    // Latest RR
    const rrValues = feeds.map(e => parseFloat(e.field1)).filter(v => !isNaN(v));
    const latest   = rrValues.length ? rrValues[rrValues.length - 1] : null;
    const zone     = rrZone(latest);

    // RR Card
    const rrCard = $("#rr-card");
    $("#rr-value").textContent = latest !== null ? latest.toFixed(1) : "—";
    rrCard.className = `hero-card rr-card fade-up zone-${zone.cls}-glow`;

    // Arc
    const pct = latest !== null ? Math.min(latest / RR_MAX, 1) : 0;
    const offset = ARC_LENGTH * (1 - pct);
    const arc = $("#rr-arc-fill");
    arc.style.strokeDashoffset = offset;
    arc.style.stroke = zone.color;

    // Ago
    const lastEntry = feeds.filter(e => e.field1 != null).slice(-1)[0];
    $("#rr-ago").textContent = lastEntry ? `Updated ${timeAgo(lastEntry.created_at)}` : "—";

    // Status Card
    const statusCard = $("#status-card");
    const statusVal  = $("#status-value");
    const statusDesc = $("#status-desc");
    const statusIcon = $("#status-icon");

    // Try field2 as a numeric quality score or textual status
    const lastF2 = feeds.filter(e => e.field2 != null && e.field2 !== "").slice(-1)[0];
    let statusText = "—";
    let statusDescText = "Waiting for data…";

    if (lastF2) {
      const f2num = parseFloat(lastF2.field2);
      if (!isNaN(f2num)) {
        // Numeric quality: treat as score 0–100 or 0–10
        statusText = f2num <= 10 ? `${f2num.toFixed(1)} / 10` : `${f2num.toFixed(0)}%`;
        if (f2num >= 7 || f2num >= 70) {
          statusDescText = "Good respiratory quality";
        } else if (f2num >= 4 || f2num >= 40) {
          statusDescText = "Fair – needs monitoring";
        } else {
          statusDescText = "Poor – take action";
        }
      } else {
        // Text status from ThingSpeak
        statusText = lastF2.field2;
        statusDescText = zone.desc;
      }
    } else {
      // Derive status from RR zone
      statusText = zone.label;
      statusDescText = zone.desc;
    }

    statusVal.textContent = statusText;
    statusVal.style.color = zone.color;
    statusDesc.textContent = statusDescText;
    statusCard.className = `hero-card status-card fade-up zone-${zone.cls}-glow`;

    // Swap icon SVG based on zone
    const icons = {
      normal: `<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="${zone.color}" stroke-width="1.8"><path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="10"/></svg>`,
      low:    `<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="${zone.color}" stroke-width="1.8"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`,
      high:   `<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="${zone.color}" stroke-width="1.8"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
      danger: `<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="${zone.color}" stroke-width="1.8"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    };
    statusIcon.innerHTML = icons[zone.cls] || icons.normal;

    heroSection.classList.remove("hidden");
  }

  // ── Render: Stats ──
  function renderStats(feeds) {
    const vals = feeds.map(e => parseFloat(e.field1)).filter(v => !isNaN(v));
    if (!vals.length) return;
    const normalCount = vals.filter(v => v >= 12 && v <= 20).length;

    $("#st-avg").textContent   = avg(vals).toFixed(1) + " bpm";
    $("#st-min").textContent   = Math.min(...vals).toFixed(1) + " bpm";
    $("#st-max").textContent   = Math.max(...vals).toFixed(1) + " bpm";
    $("#st-std").textContent   = stdDev(vals).toFixed(2);
    $("#st-count").textContent = vals.length;
    $("#st-normal").textContent = ((normalCount / vals.length) * 100).toFixed(1) + "%";

    statsSection.classList.remove("hidden");
  }

  // ── Chart defaults ──
  const CHART_OPTS = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        backgroundColor: "#141821ee",
        titleColor: "#e4e6f0",
        bodyColor: "#e4e6f0",
        borderColor: "#262d3d",
        borderWidth: 1,
        padding: 10,
        callbacks: { title: (items) => niceDateTime(items[0].label) }
      }
    },
    scales: {
      x: { type: "time", grid: { color: "#262d3d44" }, ticks: { color: "#7a809a", maxTicksLimit: 10, font: { size: 11 } } },
      y: { grid: { color: "#262d3d44" }, ticks: { color: "#7a809a", font: { size: 11 } } }
    }
  };

  // ── Render: Charts ──
  function renderCharts(feeds) {
    // ─ RR line chart with zone bands ─
    const rrLabels = [];
    const rrData   = [];
    const rrColors = [];
    feeds.forEach(e => {
      const v = parseFloat(e.field1);
      if (!isNaN(v)) {
        rrLabels.push(new Date(e.created_at));
        rrData.push(v);
        rrColors.push(rrZone(v).color);
      }
    });

    if (chartRR) {
      chartRR.data.labels = rrLabels;
      chartRR.data.datasets[0].data = rrData;
      chartRR.data.datasets[0].segment = { borderColor: (ctx) => rrColors[ctx.p1DataIndex] };
      chartRR.update("none");
    } else {
      chartRR = new Chart($("#chart-rr").getContext("2d"), {
        type: "line",
        data: {
          labels: rrLabels,
          datasets: [{
            label: "Respiration Rate",
            data: rrData,
            borderWidth: 2.5,
            tension: 0.35,
            pointRadius: 0,
            pointHitRadius: 8,
            fill: false,
            segment: { borderColor: (ctx) => rrColors[ctx.p1DataIndex] }
          }]
        },
        options: {
          ...CHART_OPTS,
          plugins: {
            ...CHART_OPTS.plugins,
            annotation: undefined // zone bands drawn via chartAreaBorder plugin below
          },
          scales: {
            ...CHART_OPTS.scales,
            y: { ...CHART_OPTS.scales.y, suggestedMin: 0, suggestedMax: 35 }
          }
        },
        plugins: [{
          id: "zoneBands",
          beforeDraw(chart) {
            const { ctx: c, chartArea: { left, right, top, bottom }, scales: { y } } = chart;
            const bands = [
              { min: 0,  max: 12, color: "rgba(116,185,255,.07)" },
              { min: 12, max: 20, color: "rgba(0,184,148,.07)" },
              { min: 20, max: 25, color: "rgba(225,112,85,.07)" },
              { min: 25, max: 50, color: "rgba(214,48,49,.07)" },
            ];
            bands.forEach(b => {
              const yTop = y.getPixelForValue(Math.min(b.max, y.max));
              const yBot = y.getPixelForValue(Math.max(b.min, y.min));
              if (yTop < bottom && yBot > top) {
                c.fillStyle = b.color;
                c.fillRect(left, Math.max(yTop, top), right - left, Math.min(yBot, bottom) - Math.max(yTop, top));
              }
            });
          }
        }]
      });
    }

    // ─ Status timeline (field2) ─
    const stLabels = [];
    const stData   = [];
    const stColors = [];
    feeds.forEach(e => {
      const v = parseFloat(e.field2);
      if (!isNaN(v)) {
        stLabels.push(new Date(e.created_at));
        stData.push(v);
        // Color based on value scale
        if (v >= 7 || v >= 70) stColors.push("#00b894");
        else if (v >= 4 || v >= 40) stColors.push("#fdcb6e");
        else stColors.push("#d63031");
      }
    });

    if (stData.length) {
      if (chartStatus) {
        chartStatus.data.labels = stLabels;
        chartStatus.data.datasets[0].data = stData;
        chartStatus.data.datasets[0].backgroundColor = stColors;
        chartStatus.update("none");
      } else {
        chartStatus = new Chart($("#chart-status").getContext("2d"), {
          type: "bar",
          data: {
            labels: stLabels,
            datasets: [{
              label: "Respiratory Quality",
              data: stData,
              backgroundColor: stColors,
              borderRadius: 3,
              barPercentage: .6
            }]
          },
          options: {
            ...CHART_OPTS,
            scales: {
              ...CHART_OPTS.scales,
              y: { ...CHART_OPTS.scales.y, suggestedMin: 0 }
            }
          }
        });
      }
    }

    // ─ Distribution histogram ─
    const vals = feeds.map(e => parseFloat(e.field1)).filter(v => !isNaN(v));
    const buckets = { "0–8": 0, "8–12": 0, "12–16": 0, "16–20": 0, "20–25": 0, "25–30": 0, "30+": 0 };
    vals.forEach(v => {
      if (v < 8)       buckets["0–8"]++;
      else if (v < 12) buckets["8–12"]++;
      else if (v < 16) buckets["12–16"]++;
      else if (v < 20) buckets["16–20"]++;
      else if (v < 25) buckets["20–25"]++;
      else if (v < 30) buckets["25–30"]++;
      else             buckets["30+"]++;
    });
    const distLabels = Object.keys(buckets);
    const distData   = Object.values(buckets);
    const distColors = ["#74b9ff","#74b9ff","#00b894","#00b894","#e17055","#d63031","#d63031"];

    if (chartDist) {
      chartDist.data.datasets[0].data = distData;
      chartDist.update("none");
    } else {
      chartDist = new Chart($("#chart-distribution").getContext("2d"), {
        type: "bar",
        data: {
          labels: distLabels,
          datasets: [{
            label: "Count",
            data: distData,
            backgroundColor: distColors,
            borderRadius: 5,
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            x: { grid: { display: false }, ticks: { color: "#7a809a", font: { size: 11 } } },
            y: { grid: { color: "#262d3d44" }, ticks: { color: "#7a809a", stepSize: 1, font: { size: 11 } } }
          }
        }
      });
    }

    chartsSection.classList.remove("hidden");
  }

  // ── Render: Table ──
  function renderTable(feeds) {
    const tbody = $("#table-body");
    const rows  = feeds.slice().reverse().slice(0, 100);

    tbody.innerHTML = rows.map(e => {
      const rr = parseFloat(e.field1);
      const zone = rrZone(rr);
      const f2 = e.field2 ?? "—";

      return `<tr>
        <td>${e.entry_id}</td>
        <td>${niceDateTime(e.created_at)}</td>
        <td>${!isNaN(rr) ? rr.toFixed(1) : "—"}</td>
        <td>${f2}</td>
        <td><span class="badge badge-${zone.cls}">${zone.label}</span></td>
      </tr>`;
    }).join("");

    tableSection.classList.remove("hidden");
  }

  // ── CSV Export ──
  function exportCSV() {
    if (!feedData.length) return;
    const header = ["entry_id","timestamp","respiration_rate_bpm","respiratory_status","zone"];
    const lines  = [header.join(",")];
    feedData.forEach(e => {
      const rr = parseFloat(e.field1);
      lines.push([
        e.entry_id,
        `"${e.created_at}"`,
        isNaN(rr) ? "" : rr,
        `"${e.field2 ?? ""}"`,
        `"${rrZone(rr).label}"`
      ].join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `respiratory_data_${channelId}_${Date.now()}.csv`;
    a.click();
  }

  // ── Main ──
  async function loadDashboard() {
    try {
      setStatus("Loading…", "loading");
      const json = await fetchData();
      feedData = json.feeds || [];

      if (!feedData.length) {
        setStatus("No data", "disconnected");
        return;
      }

      renderHero(feedData);
      renderStats(feedData);
      renderCharts(feedData);
      renderTable(feedData);

      setStatus("Connected", "connected");
    } catch (err) {
      console.error(err);
      setStatus("Error", "disconnected");
      alert("Failed to fetch data.\nCheck Channel ID / API Key.\n\n" + err.message);
    }
  }

  // ── Events ──
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    channelId  = channelIn.value.trim();
    readApiKey = apiKeyIn.value.trim();
    results    = parseInt(numResults.value, 10);
    if (!channelId) return;

    // Destroy old charts
    [chartRR, chartStatus, chartDist].forEach(c => c?.destroy());
    chartRR = chartStatus = chartDist = null;

    clearInterval(refreshTimer);
    loadDashboard();
    refreshTimer = setInterval(loadDashboard, REFRESH);
  });

  exportBtn.addEventListener("click", exportCSV);

  // ── URL Params or defaults ──
  const p = new URLSearchParams(location.search);
  const defaultChannel = p.get("channel") || "3600563";
  const defaultKey     = p.get("key")     || "06B5BZ440X6FSRWV";

  channelIn.value  = defaultChannel;
  apiKeyIn.value   = defaultKey;
  if (p.get("results")) numResults.value = p.get("results");

  // Auto-connect on load
  form.dispatchEvent(new Event("submit"));
})();
