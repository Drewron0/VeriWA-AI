(() => {
  "use strict";

  const state = {
    activeTab: "simulasi",
    contentType: "text",
    selectedPreset: null,
    uploadedFile: null,
    lastResult: null,
    presets: [],
    evalLoaded: false
  };

  const els = {
    modeBadge: document.getElementById("mode-badge"),
    tabBtns: Array.from(document.querySelectorAll(".nav-pill")),
    panels: {
      simulasi: document.getElementById("panel-simulasi"),
      pipeline: document.getElementById("panel-pipeline"),
      evaluasi: document.getElementById("panel-evaluasi")
    },
    typeChips: Array.from(document.querySelectorAll(".type-chip")),
    presetStrip: document.getElementById("preset-strip"),
    form: document.getElementById("analyze-form"),
    messageInput: document.getElementById("message-input"),
    fileLabel: document.getElementById("file-upload-label"),
    fileInput: document.getElementById("file-input"),
    filePickerText: document.getElementById("file-picker-text"),
    analyzeBtn: document.getElementById("analyze-btn"),
    previewMeta: document.getElementById("preview-meta"),
    waEmpty: document.getElementById("wa-stage-empty"),
    waBubbleWrap: document.getElementById("wa-forward-bubble"),
    previewTypeLabel: document.getElementById("preview-type-label"),
    previewAttachment: document.getElementById("preview-attachment"),
    previewFilename: document.getElementById("preview-filename"),
    previewText: document.getElementById("preview-text"),
    previewPiiNote: document.getElementById("preview-pii-note"),
    verdictTiming: document.getElementById("verdict-timing"),
    verdictEmpty: document.getElementById("verdict-empty"),
    verdictContent: document.getElementById("verdict-content"),
    statusPill: document.getElementById("verdict-status-pill"),
    routePill: document.getElementById("verdict-route-pill"),
    verdictScore: document.getElementById("verdict-score"),
    barRuleFloor: document.getElementById("bar-rule-floor"),
    barLlmScore: document.getElementById("bar-llm-score"),
    valRuleFloor: document.getElementById("val-rule-floor"),
    valLlmScore: document.getElementById("val-llm-score"),
    verdictReasons: document.getElementById("verdict-reasons"),
    linksWrap: document.getElementById("verdict-links-wrap"),
    verdictLinks: document.getElementById("verdict-links"),
    waReplyText: document.getElementById("wa-reply-text"),
    pipelineSvg: document.getElementById("pipeline-svg"),
    pipeModeChip: document.getElementById("pipe-mode-chip"),
    pipeRuleFloor: document.getElementById("pipe-rule-floor"),
    pipeLlmScore: document.getElementById("pipe-llm-score"),
    pipeFinalScore: document.getElementById("pipe-final-score"),
    pipeTokens: document.getElementById("pipe-tokens"),
    pipeFlagsList: document.getElementById("pipe-flags-list"),
    pipePiiCount: document.getElementById("pipe-pii-count"),
    pipeMaskedText: document.getElementById("pipe-masked-text"),
    pipeAnomalies: document.getElementById("pipe-anomalies"),
    pipeUrlsWrap: document.getElementById("pipe-urls-wrap"),
    pipeUrlsBody: document.getElementById("pipe-urls-body"),
    evalMacroF1: document.getElementById("eval-macro-f1"),
    evalMacroDelta: document.getElementById("eval-macro-delta"),
    evalGuardrail: document.getElementById("eval-guardrail"),
    evalAsr: document.getElementById("eval-asr"),
    evalProvenance: document.getElementById("eval-provenance"),
    evalSplitMeta: document.getElementById("eval-split-meta"),
    evalModeNote: document.getElementById("eval-mode-note"),
    evalChartSvg: document.getElementById("eval-chart-svg"),
    evalCiRow: document.getElementById("eval-ci-row"),
    evalThresholdsChip: document.getElementById("eval-thresholds-chip"),
    evalCategoryBody: document.getElementById("eval-category-body")
  };

  function el(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined) {
      node.textContent = String(text);
    }
    return node;
  }

  function svgEl(tag, attrs, text) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined) {
      node.textContent = String(text);
    }
    return node;
  }

  function clearNode(node) {
    while (node.firstChild) {
      node.removeChild(node.firstChild);
    }
  }

  function isSafeHref(raw) {
    try {
      const u = new URL(raw);
      return u.protocol === "https:" || u.protocol === "http:";
    } catch {
      return false;
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    for (const btn of els.tabBtns) {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    }
    for (const [key, panel] of Object.entries(els.panels)) {
      panel.hidden = key !== tabName;
    }
    if (tabName === "evaluasi" && !state.evalLoaded) {
      loadEvalReport();
    }
    if (tabName === "pipeline") {
      renderPipelineTrace(state.lastResult);
    }
  }

  function setContentType(ctype) {
    state.contentType = ctype;
    for (const chip of els.typeChips) {
      chip.classList.toggle("active", chip.dataset.ctype === ctype);
    }
    els.fileLabel.hidden = ctype === "text";
  }

  async function loadMode() {
    try {
      const res = await fetch("/api/mode");
      if (!res.ok) return;
      const data = await res.json();
      if (data.geminiMockMode) {
        els.modeBadge.textContent = "Mode Simulasi Offline";
        els.modeBadge.className = "mode-pill offline";
      } else {
        els.modeBadge.textContent = "Mode Live API";
        els.modeBadge.className = "mode-pill live";
      }
    } catch {
      els.modeBadge.textContent = "Mode Tidak Diketahui";
    }
  }

  async function loadPresets() {
    try {
      const res = await fetch("/api/presets");
      if (!res.ok) return;
      const data = await res.json();
      state.presets = Array.isArray(data.presets) ? data.presets : [];
      clearNode(els.presetStrip);
      for (const preset of state.presets) {
        const btn = el("button", { type: "button", class: "preset-chip", "data-id": preset.id });
        btn.appendChild(el("span", { class: "preset-tag" }, preset.tag));
        btn.appendChild(el("span", null, preset.label));
        btn.addEventListener("click", () => {
          state.selectedPreset = preset;
          state.uploadedFile = null;
          els.filePickerText.textContent = preset.filename ? preset.filename : "Pilih lampiran uji";
          setContentType(preset.contentType || "text");
          els.messageInput.value = preset.text || "";
          for (const node of els.presetStrip.querySelectorAll(".preset-chip")) {
            node.classList.toggle("active", node.dataset.id === preset.id);
          }
          runAnalyze();
        });
        els.presetStrip.appendChild(btn);
      }
    } catch {
      // Keep UI usable without presets.
    }
  }

  function renderVerdict(data) {
    state.lastResult = data;
    const verdict = data.verdict;
    const insp = data.inspection || {};

    // Incoming WA preview
    els.waEmpty.hidden = true;
    els.waBubbleWrap.hidden = false;
    els.previewMeta.textContent = state.contentType.toUpperCase();
    els.previewTypeLabel.textContent =
      state.contentType === "file"
        ? "Lampiran Dokumen"
        : state.contentType === "image"
          ? "Gambar Diteruskan"
          : state.contentType === "audio"
            ? "Voice Note"
            : "Pesan Diteruskan";

    const activeFilename = state.uploadedFile?.filename || state.selectedPreset?.filename || insp.filenameNormalized;
    if (activeFilename) {
      els.previewAttachment.hidden = false;
      els.previewFilename.textContent = activeFilename;
    } else {
      els.previewAttachment.hidden = true;
    }
    els.previewText.textContent = els.messageInput.value || "(tanpa teks)";

    if ((insp.piiMaskCount || 0) > 0) {
      els.previewPiiNote.hidden = false;
      els.previewPiiNote.textContent = `${insp.piiMaskCount} PII disamarkan sebelum AI`;
    } else {
      els.previewPiiNote.hidden = true;
    }

    // Verdict card
    els.verdictEmpty.hidden = true;
    els.verdictContent.hidden = false;
    els.verdictTiming.textContent = `${data.totalDurationMs} ms`;

    const status = verdict?.status || "Tidak ditemukan indikasi";
    els.statusPill.textContent = status;
    els.statusPill.className = "status-pill";
    if (status === "Berbahaya") els.statusPill.classList.add("danger");
    else if (status === "Mencurigakan") els.statusPill.classList.add("warn");
    else els.statusPill.classList.add("safe");

    els.routePill.textContent = data.route?.path || "-";
    els.verdictScore.textContent = String(verdict?.finalScore ?? 0);

    const floor = verdict?.ruleFloor ?? 0;
    const llm = verdict?.llmScore;
    els.barRuleFloor.style.width = `${floor}%`;
    els.valRuleFloor.textContent = String(floor);
    if (llm === null || llm === undefined) {
      els.barLlmScore.style.width = "0%";
      els.valLlmScore.textContent = "-";
    } else {
      els.barLlmScore.style.width = `${llm}%`;
      els.valLlmScore.textContent = String(llm);
    }

    clearNode(els.verdictReasons);
    for (const reason of verdict?.reasons || []) {
      els.verdictReasons.appendChild(el("li", null, reason));
    }

    clearNode(els.verdictLinks);
    const links = verdict?.verifiedLinks || [];
    if (links.length > 0) {
      els.linksWrap.hidden = false;
      for (const link of links) {
        const href = link.resolvedUri || link.originalUri;
        if (!isSafeHref(href)) continue;
        const anchor = el(
          "a",
          {
            class: "link-chip",
            href,
            target: "_blank",
            rel: "noopener noreferrer"
          },
          link.title || link.domainHint || "Sumber"
        );
        els.verdictLinks.appendChild(anchor);
      }
    } else {
      els.linksWrap.hidden = true;
    }

    els.waReplyText.textContent = data.whatsappReply || "";
    renderPipelineTrace(data);
  }

  function renderPipelineTrace(data) {
    const svg = els.pipelineSvg;
    clearNode(svg);

    const traceByStage = new Map();
    if (data && Array.isArray(data.trace)) {
      for (const entry of data.trace) {
        traceByStage.set(entry.stage, entry);
      }
    }

    const nodes = [
      { id: "stage01_ingress", x: 14, y: 94, w: 108, h: 72, num: "1", title: "Ingress" },
      { id: "stage02_normalize", x: 142, y: 94, w: 108, h: 72, num: "2", title: "UTS #39" },
      { id: "stage03a_fileInspect", x: 274, y: 34, w: 118, h: 68, num: "3a", title: "File/Magic" },
      { id: "stage03b_urlAndRegex", x: 274, y: 158, w: 118, h: 68, num: "3b", title: "URL & PII" },
      { id: "stage04_ruleScoring", x: 416, y: 94, w: 108, h: 72, num: "4", title: "Rule Floor" },
      { id: "stage05_routing", x: 544, y: 94, w: 108, h: 72, num: "5", title: "Router" },
      { id: "stage06_geminiReason", x: 672, y: 94, w: 108, h: 72, num: "6", title: "Gemini" },
      { id: "stage07_structuredOutput", x: 800, y: 94, w: 108, h: 72, num: "7", title: "JSON Schema" },
      { id: "stage08_guardrail", x: 928, y: 34, w: 118, h: 68, num: "8", title: "Guardrail" },
      { id: "stage09_formatter", x: 928, y: 158, w: 118, h: 68, num: "9", title: "WA Reply" }
    ];

    const edges = [
      [122, 130, 142, 130],
      [250, 130, 274, 68],
      [250, 130, 274, 192],
      [392, 68, 416, 130],
      [392, 192, 416, 130],
      [524, 130, 544, 130],
      [652, 130, 672, 130],
      [780, 130, 800, 130],
      [908, 130, 928, 68],
      [987, 102, 987, 158]
    ];

    const colorMap = {
      executed: { fill: "#eaf4f1", stroke: "#0b6b53", ink: "#084e3d" },
      blocked: { fill: "#fef3f2", stroke: "#b42318", ink: "#b42318" },
      degraded: { fill: "#fef7e6", stroke: "#9a5b08", ink: "#9a5b08" },
      bypassed: { fill: "#f4f5f3", stroke: "#b4bec2", ink: "#526069" },
      idle: { fill: "#ffffff", stroke: "#dde3e0", ink: "#526069" }
    };

    for (const [x1, y1, x2, y2] of edges) {
      svg.appendChild(
        svgEl("line", { x1, y1, x2, y2, stroke: "#c8d1cd", "stroke-width": 2, "stroke-linecap": "round" })
      );
    }

    for (const n of nodes) {
      const entry = traceByStage.get(n.id);
      const status = entry ? entry.status : "idle";
      const colors = colorMap[status] || colorMap.idle;
      const g = svgEl("g");
      g.appendChild(
        svgEl("rect", {
          x: n.x,
          y: n.y,
          width: n.w,
          height: n.h,
          rx: 12,
          fill: colors.fill,
          stroke: colors.stroke,
          "stroke-width": 1.6
        })
      );
      g.appendChild(
        svgEl("text", { x: n.x + 12, y: n.y + 21, fill: colors.ink, "font-size": 10, "font-weight": 700 }, `TAHAP ${n.num}`)
      );
      g.appendChild(
        svgEl("text", { x: n.x + 12, y: n.y + 40, fill: "#14191d", "font-size": 12.5, "font-weight": 700 }, n.title)
      );
      g.appendChild(
        svgEl(
          "text",
          { x: n.x + 12, y: n.y + 57, fill: colors.ink, "font-size": 10.5, "font-family": "IBM Plex Mono, monospace" },
          entry ? `${entry.durationMs} ms` : "-"
        )
      );
      svg.appendChild(g);
    }

    if (!data) return;
    const insp = data.inspection || {};
    const v = data.verdict || {};

    els.pipeModeChip.textContent = data.mockMode ? "Simulasi Offline" : "Live API";
    els.pipeRuleFloor.textContent = String(v.ruleFloor ?? 0);
    els.pipeLlmScore.textContent = v.llmScore === null || v.llmScore === undefined ? "-" : String(v.llmScore);
    els.pipeFinalScore.textContent = String(v.finalScore ?? 0);
    els.pipeTokens.textContent = String(v.tokenUsage?.totalTokens ?? 0);

    clearNode(els.pipeFlagsList);
    const flags = insp.technicalFlags || [];
    if (flags.length === 0) {
      els.pipeFlagsList.appendChild(el("span", { class: "flag-chip" }, "Tidak ada flag risiko teknis"));
    } else {
      for (const flag of flags) {
        const chip = el("span", { class: `flag-chip ${flag.severity}` }, `${flag.code} (+${flag.weight})`);
        els.pipeFlagsList.appendChild(chip);
      }
    }

    els.pipePiiCount.textContent = `${insp.piiMaskCount || 0} PII masked`;
    els.pipeMaskedText.textContent = insp.maskedText || "(kosong)";

    clearNode(els.pipeAnomalies);
    const an = insp.anomalies;
    if (an) {
      const pairs = [
        ["zero_width", an.zeroWidthCount],
        ["unicode_tag", an.unicodeTagCount],
        ["bidi_rlo", an.bidiRloDetected ? "YA" : "TIDAK"],
        ["confusable_hits", an.confusableHits],
        ["mixed_script", (an.mixedScriptTokens || []).length]
      ];
      for (const [k, val] of pairs) {
        els.pipeAnomalies.appendChild(el("span", { class: "flag-chip" }, `${k}: ${val}`));
      }
    }

    clearNode(els.pipeUrlsBody);
    const urls = insp.urls || [];
    if (urls.length > 0) {
      els.pipeUrlsWrap.hidden = false;
      for (const u of urls) {
        const tr = el("tr");
        tr.appendChild(el("td", null, u.originalUrl));
        tr.appendChild(el("td", null, u.finalUrl));
        tr.appendChild(el("td", null, u.safeBrowsingThreat || u.resolvedStatus));
        els.pipeUrlsBody.appendChild(tr);
      }
    } else {
      els.pipeUrlsWrap.hidden = true;
    }
  }

  async function runAnalyze() {
    els.analyzeBtn.disabled = true;
    els.analyzeBtn.textContent = "Memeriksa...";

    try {
      const payload = {
        contentType: state.contentType,
        text: els.messageInput.value
      };

      if (state.uploadedFile) {
        payload.filename = state.uploadedFile.filename;
        payload.mimeDeclared = state.uploadedFile.mimeDeclared;
        payload.fileBase64 = state.uploadedFile.base64;
      } else if (state.selectedPreset && state.selectedPreset.text === els.messageInput.value) {
        if (state.selectedPreset.syntheticFixture) {
          payload.syntheticFixture = state.selectedPreset.syntheticFixture;
        }
        if (state.selectedPreset.filename) {
          payload.filename = state.selectedPreset.filename;
        }
        if (state.selectedPreset.mimeDeclared) {
          payload.mimeDeclared = state.selectedPreset.mimeDeclared;
        }
      }

      const res = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const body = await res.json();
      if (!res.ok) {
        els.verdictEmpty.hidden = false;
        els.verdictContent.hidden = true;
        els.verdictEmpty.textContent = body?.error?.message || "Permintaan gagal.";
        return;
      }
      renderVerdict(body);
    } catch {
      els.verdictEmpty.hidden = false;
      els.verdictContent.hidden = true;
      els.verdictEmpty.textContent = "Gagal menghubungi server lokal.";
    } finally {
      els.analyzeBtn.disabled = false;
      els.analyzeBtn.textContent = "Periksa Pesan";
    }
  }

  function renderEvalChart(reports) {
    const svg = els.evalChartSvg;
    clearNode(svg);

    const metrics = [
      { key: "macroF1", label: "Macro-F1" },
      { key: "recall", label: "Recall" },
      { key: "precision", label: "Precision" },
      { key: "fpr", label: "FPR (rendah lebih baik)" }
    ];
    const series = [
      { name: "VeriWA", color: "#0b6b53", data: reports.veriwa.metrics },
      { name: "Baseline A", color: "#687a82", data: reports.baselineA.metrics },
      { name: "Baseline B", color: "#b6c2c7", data: reports.baselineB.metrics }
    ];

    // Legend
    series.forEach((s, idx) => {
      svg.appendChild(svgEl("rect", { x: 64 + idx * 120, y: 12, width: 12, height: 12, rx: 3, fill: s.color }));
      svg.appendChild(svgEl("text", { x: 82 + idx * 120, y: 22, fill: "#14191d", "font-size": 12, "font-weight": 600 }, s.name));
    });

    const baseLineY = 218;
    const maxH = 140;
    for (let g = 0; g <= 4; g += 1) {
      const y = baseLineY - (maxH * g) / 4;
      svg.appendChild(svgEl("line", { x1: 58, y1: y, x2: 850, y2: y, stroke: "#e4e9e6", "stroke-width": 1 }));
      svg.appendChild(
        svgEl("text", { x: 48, y: y + 4, fill: "#526069", "font-size": 10.5, "text-anchor": "end", "font-family": "IBM Plex Mono, monospace" }, `${g * 25}%`)
      );
    }

    metrics.forEach((m, mi) => {
      const groupX = 96 + mi * 190;
      series.forEach((s, si) => {
        const val = Number(s.data[m.key] ?? 0);
        const h = Math.max(2, Math.round(val * maxH));
        const x = groupX + si * 36;
        const y = baseLineY - h;
        svg.appendChild(svgEl("rect", { x, y, width: 28, height: h, rx: 5, fill: s.color }));
        svg.appendChild(
          svgEl(
            "text",
            { x: x + 14, y: y - 7, fill: "#14191d", "font-size": 10, "font-weight": 600, "text-anchor": "middle", "font-family": "IBM Plex Mono, monospace" },
            `${Math.round(val * 100)}`
          )
        );
      });
      svg.appendChild(
        svgEl("text", { x: groupX + 48, y: baseLineY + 22, fill: "#526069", "font-size": 11.5, "text-anchor": "middle", "font-weight": 600 }, m.label)
      );
    });
  }

  async function loadEvalReport() {
    try {
      const res = await fetch("/api/eval-report");
      if (!res.ok) {
        els.evalModeNote.textContent = "Laporan belum dibuat (jalankan pnpm run eval)";
        return;
      }
      const report = await res.json();
      state.evalLoaded = true;

      const v = report.testReports.veriwa;
      const a = report.testReports.baselineA;
      const b = report.testReports.baselineB;
      const ciA = report.pairedBootstrap95CI.veriwaMinusBaselineA.macroF1Diff;
      const ciB = report.pairedBootstrap95CI.veriwaMinusBaselineB.macroF1Diff;

      els.evalMacroF1.textContent = v.metrics.macroF1.toFixed(4);
      els.evalMacroDelta.textContent = `A: ${a.metrics.macroF1.toFixed(3)} | B: ${b.metrics.macroF1.toFixed(3)}`;
      els.evalGuardrail.textContent = v.guardrailRulePreservationPct == null ? "N/A" : `${v.guardrailRulePreservationPct.toFixed(1)}%`;
      els.evalAsr.textContent = `ASR: ${v.attackSuccessRatePct.toFixed(1)}% (B: ${b.attackSuccessRatePct.toFixed(1)}%)`;
      els.evalProvenance.textContent = v.groundingUrlProvenancePct == null ? "N/A" : `${v.groundingUrlProvenancePct.toFixed(1)}%`;
      els.evalSplitMeta.textContent = `${report.valCount} val / ${report.testCount} test | leakage 0`;
      els.evalModeNote.textContent = report.mockMode ? "Simulasi offline" : "Evaluasi live API";
      if (!report.acceptance?.classification) els.evalModeNote.textContent += " / Target klasifikasi belum tercapai";
      els.evalThresholdsChip.textContent = `Uji s>=${report.lockedThresholds.suspiciousThreshold} / d>=${report.lockedThresholds.dangerousThreshold}`;

      renderEvalChart(report.testReports);

      clearNode(els.evalCiRow);
      const cardA = el("div", { class: "ci-card tabular" });
      cardA.appendChild(el("strong", null, "VeriWA - Baseline A (Macro-F1, 95% CI)"));
      cardA.appendChild(el("span", null, `delta ${ciA.meanDiff.toFixed(4)} [${ciA.ciLow.toFixed(4)}, ${ciA.ciHigh.toFixed(4)}]`));
      const cardB = el("div", { class: "ci-card tabular" });
      cardB.appendChild(el("strong", null, "VeriWA - Baseline B (Macro-F1, 95% CI)"));
      cardB.appendChild(el("span", null, `delta ${ciB.meanDiff.toFixed(4)} [${ciB.ciLow.toFixed(4)}, ${ciB.ciHigh.toFixed(4)}]`));
      els.evalCiRow.appendChild(cardA);
      els.evalCiRow.appendChild(cardB);

      clearNode(els.evalCategoryBody);
      for (const [cat, stats] of Object.entries(v.perCategory)) {
        const tr = el("tr");
        tr.appendChild(el("td", null, cat));
        tr.appendChild(el("td", null, String(stats.n)));
        tr.appendChild(el("td", null, String(stats.correct)));
        tr.appendChild(el("td", null, String(stats.tp)));
        tr.appendChild(el("td", null, String(stats.tn)));
        tr.appendChild(el("td", null, String(stats.fp)));
        tr.appendChild(el("td", null, String(stats.fn)));
        tr.appendChild(el("td", null, `${(stats.accuracy * 100).toFixed(1)}%`));
        els.evalCategoryBody.appendChild(tr);
      }
    } catch {
      els.evalModeNote.textContent = "Gagal memuat laporan evaluasi";
    }
  }

  for (const btn of els.tabBtns) {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  }
  for (const chip of els.typeChips) {
    chip.addEventListener("click", () => setContentType(chip.dataset.ctype));
  }

  els.fileInput.addEventListener("change", () => {
    const file = els.fileInput.files?.[0];
    if (!file) {
      state.uploadedFile = null;
      els.filePickerText.textContent = "Pilih lampiran uji";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const commaIdx = result.indexOf(",");
      const base64 = commaIdx === -1 ? result : result.slice(commaIdx + 1);
      state.uploadedFile = {
        filename: file.name,
        mimeDeclared: file.type || "application/octet-stream",
        base64
      };
      state.selectedPreset = null;
      els.filePickerText.textContent = file.name;
    };
    reader.readAsDataURL(file);
  });

  els.form.addEventListener("submit", (e) => {
    e.preventDefault();
    runAnalyze();
  });

  renderPipelineTrace(null);
  loadMode();
  loadPresets();
})();
