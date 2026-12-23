// Interactive SVG charts and release breakdown for Sciget App / Neurodesk App
// downloads from GitHub Releases (scigetorg/neurodesk-app).
(function () {
  var SVG_NS = "http://www.w3.org/2000/svg";
  var MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // Bottom-to-top stacking order so Windows & Linux remain legible beneath macOS.
  var STACK_SERIES = [
    { key: "windows", label: "Windows", color: "#3b82f6" },
    { key: "linux", label: "Linux", color: "#e6833a" },
    { key: "macos", label: "macOS", color: "#22c55e" }
  ];
  var TOOLTIP_SERIES = STACK_SERIES.slice().reverse();

  function formatNumber(value) {
    return new Intl.NumberFormat().format(Number(value || 0));
  }

  function formatDate(value) {
    if (!value) return "";
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC"
    });
  }

  function formatShortDate(value) {
    return String(value || "").slice(0, 10);
  }

  function svgEl(name, attrs) {
    var el = document.createElementNS(SVG_NS, name);
    Object.keys(attrs || {}).forEach(function (key) {
      el.setAttribute(key, attrs[key]);
    });
    return el;
  }

  function niceStep(rough) {
    var safe = Math.max(rough, 1);
    var magnitude = Math.pow(10, Math.floor(Math.log10(safe)));
    var candidates = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i] * magnitude >= safe) {
        return candidates[i] * magnitude;
      }
    }
    return 10 * magnitude;
  }

  function classifyAsset(name) {
    if (/windows.*\.exe$/i.test(name)) return "windows";
    if (/(debian|fedora).*\.(deb|rpm)$/i.test(name)) return "linux";
    if (/macos.*\.(dmg|zip)$/i.test(name)) return "macos";
    return null;
  }

  function summarizeRawReleases(rawReleases, repo) {
    var releases = [];
    (Array.isArray(rawReleases) ? rawReleases : []).forEach(function (release) {
      if (!release || release.draft || release.prerelease || !release.published_at || !release.tag_name) {
        return;
      }
      var counts = { windows: 0, linux: 0, macos: 0 };
      (Array.isArray(release.assets) ? release.assets : []).forEach(function (asset) {
        var platform = classifyAsset(String(asset.name || ""));
        if (platform) {
          counts[platform] += Number(asset.download_count || 0);
        }
      });
      releases.push({
        tag: release.tag_name,
        publishedAt: release.published_at,
        windows: counts.windows,
        linux: counts.linux,
        macos: counts.macos,
        total: counts.windows + counts.linux + counts.macos
      });
    });
    releases.sort(function (a, b) {
      return Date.parse(a.publishedAt) - Date.parse(b.publishedAt);
    });
    var totals = releases.reduce(function (acc, r) {
      acc.windows += r.windows;
      acc.linux += r.linux;
      acc.macos += r.macos;
      acc.all += r.total;
      return acc;
    }, { windows: 0, linux: 0, macos: 0, all: 0 });
    return {
      generatedAt: new Date().toISOString(),
      repo: repo,
      repoUrl: "https://github.com/" + repo,
      unavailable: releases.length === 0,
      totals: totals,
      releases: releases
    };
  }

  function computeCumulative(releases) {
    var running = { windows: 0, linux: 0, macos: 0, total: 0 };
    return releases.map(function (r) {
      running.windows += Number(r.windows || 0);
      running.linux += Number(r.linux || 0);
      running.macos += Number(r.macos || 0);
      running.total += Number(r.total || 0);
      return {
        tag: r.tag,
        publishedAt: r.publishedAt,
        timestamp: Date.parse(r.publishedAt),
        release: r,
        windows: running.windows,
        linux: running.linux,
        macos: running.macos,
        total: running.total
      };
    });
  }

  function renderStatus(block, message) {
    block.textContent = "";
    var status = document.createElement("span");
    status.className = "user-metrics__status";
    status.textContent = message;
    block.append(status);
  }

  function addMetric(container, value, label, accentColor) {
    var metric = document.createElement("span");
    metric.className = "user-metrics__metric";
    var num = document.createElement("strong");
    num.textContent = value;
    var text = document.createElement("span");
    if (accentColor) {
      var dot = document.createElement("span");
      dot.className = "app-downloads__swatch";
      dot.style.background = accentColor;
      text.append(dot, document.createTextNode(label));
    } else {
      text.textContent = label;
    }
    metric.append(num, text);
    container.append(metric);
  }

  function buildLegend(noteText) {
    var legend = document.createElement("div");
    legend.className = "user-metrics__legend";
    TOOLTIP_SERIES.forEach(function (series) {
      var item = document.createElement("span");
      item.className = "user-metrics__legend-item";
      var swatch = document.createElement("span");
      swatch.className = "user-metrics__legend-swatch";
      swatch.style.background = series.color;
      var text = document.createElement("span");
      text.textContent = series.label;
      item.append(swatch, text);
      legend.append(item);
    });
    if (noteText) {
      var note = document.createElement("span");
      note.className = "app-downloads__scale-note";
      note.textContent = noteText;
      legend.append(note);
    }
    return legend;
  }

  function buildTooltip(includeDelta) {
    var tooltip = document.createElement("div");
    tooltip.className = "user-metrics__tooltip";
    tooltip.style.display = "none";
    var title = document.createElement("div");
    title.className = "user-metrics__tooltip-title";
    tooltip.append(title);

    var totalRow = document.createElement("div");
    totalRow.className = "user-metrics__tooltip-row";
    var totalKey = document.createElement("span");
    totalKey.className = "user-metrics__tooltip-key user-metrics__tooltip-key--blank";
    var totalVal = document.createElement("strong");
    var totalLbl = document.createElement("span");
    totalRow.append(totalKey, totalVal, totalLbl);
    tooltip.append(totalRow);

    var valueNodes = {};
    var labelNodes = {};
    TOOLTIP_SERIES.forEach(function (series) {
      var row = document.createElement("div");
      row.className = "user-metrics__tooltip-row";
      var key = document.createElement("span");
      key.className = "user-metrics__tooltip-key";
      key.style.borderTopColor = series.color;
      var val = document.createElement("strong");
      var lbl = document.createElement("span");
      lbl.textContent = series.label;
      row.append(key, val, lbl);
      tooltip.append(row);
      valueNodes[series.key] = val;
      labelNodes[series.key] = lbl;
    });

    return {
      el: tooltip,
      title: title,
      totalVal: totalVal,
      totalLbl: totalLbl,
      valueNodes: valueNodes,
      labelNodes: labelNodes,
      includeDelta: includeDelta
    };
  }

  function positionTooltip(figure, tooltipEl, px, py, viewWidth, viewHeight) {
    var rect = figure.getBoundingClientRect();
    var scaleX = rect.width / viewWidth;
    var scaleY = (rect.width * (viewHeight / viewWidth)) / viewHeight;
    var left = px * scaleX + 12;
    if (left + tooltipEl.offsetWidth + 8 > rect.width) {
      left = px * scaleX - tooltipEl.offsetWidth - 12;
    }
    var top = Math.max(8, Math.min(py * scaleY - 12, rect.height - tooltipEl.offsetHeight - 16));
    tooltipEl.style.left = Math.max(4, left) + "px";
    tooltipEl.style.top = Math.max(8, top) + "px";
  }

  function renderCumulativeChart(cumulative) {
    var width = 760;
    var height = 340;
    var maxValue = cumulative[cumulative.length - 1].total;
    var step = niceStep(Math.max(maxValue, 1) / 4);
    var yMax = Math.ceil(maxValue / step) * step;
    var margin = {
      top: 28,
      right: 24,
      bottom: 36,
      left: 16 + 8 * String(formatNumber(yMax)).length
    };
    var plotWidth = width - margin.left - margin.right;
    var plotHeight = height - margin.top - margin.bottom;

    var minTime = cumulative[0].timestamp;
    var maxTime = cumulative[cumulative.length - 1].timestamp;
    var hasTimeSpan = Number.isFinite(minTime) && Number.isFinite(maxTime) && maxTime > minTime;

    function xForTimestamp(ts) {
      return margin.left + (plotWidth * (ts - minTime)) / (maxTime - minTime);
    }

    function x(index) {
      if (hasTimeSpan && Number.isFinite(cumulative[index].timestamp)) {
        return xForTimestamp(cumulative[index].timestamp);
      }
      return cumulative.length > 1
        ? margin.left + (plotWidth * index) / (cumulative.length - 1)
        : margin.left + plotWidth / 2;
    }

    function y(value) {
      return margin.top + plotHeight - (plotHeight * value) / (yMax || 1);
    }

    var last = cumulative[cumulative.length - 1];
    var figure = document.createElement("figure");
    figure.className = "user-metrics__chart app-downloads__chart";
    figure.setAttribute("tabindex", "0");
    figure.setAttribute(
      "aria-label",
      "Cumulative Sciget App downloads over time across " + cumulative.length +
        " stable releases, reaching " + formatNumber(last.total) +
        " downloads as of " + formatShortDate(last.publishedAt) +
        ". Release values are listed in the table below."
    );

    var svg = svgEl("svg", {
      viewBox: "0 0 " + width + " " + height,
      role: "img",
      "aria-hidden": "true"
    });

    // Horizontal gridlines & ticks
    for (var tickVal = 0; tickVal <= yMax; tickVal += step) {
      var py = y(tickVal);
      svg.append(svgEl("line", {
        x1: margin.left,
        x2: width - margin.right,
        y1: py,
        y2: py,
        class: tickVal === 0 ? "user-metrics__baseline" : "user-metrics__gridline"
      }));
      var yLabel = svgEl("text", {
        x: margin.left - 8,
        y: py + 4,
        "text-anchor": "end",
        class: "user-metrics__tick"
      });
      yLabel.textContent = formatNumber(tickVal);
      svg.append(yLabel);
    }

    // X-axis ticks (calendar years when spanning >= 18 months, otherwise release dates)
    if (hasTimeSpan && maxTime - minTime > 450 * 86400 * 1000) {
      var startYear = new Date(minTime).getUTCFullYear();
      var endYear = new Date(maxTime).getUTCFullYear();
      var placedXs = [];
      for (var yr = startYear; yr <= endYear; yr++) {
        var janTs = Date.UTC(yr, 0, 1);
        if (janTs < minTime || janTs > maxTime) continue;
        var tickX = xForTimestamp(janTs);
        placedXs.push(tickX);
        var yrLabel = svgEl("text", {
          x: tickX,
          y: height - margin.bottom + 22,
          "text-anchor": "middle",
          class: "user-metrics__tick"
        });
        yrLabel.textContent = String(yr);
        svg.append(yrLabel);
      }
      var firstX = x(0);
      if (!placedXs.length || Math.abs(placedXs[0] - firstX) > 64) {
        var firstDate = new Date(minTime);
        var startTick = svgEl("text", {
          x: firstX,
          y: height - margin.bottom + 22,
          "text-anchor": "start",
          class: "user-metrics__tick"
        });
        startTick.textContent = MONTH_SHORT[firstDate.getUTCMonth()] + " " +
          String(firstDate.getUTCFullYear()).slice(2);
        svg.append(startTick);
      }
    } else {
      var stride = Math.max(1, Math.ceil(cumulative.length / 6));
      cumulative.forEach(function (entry, index) {
        if (index % stride !== 0 && index !== cumulative.length - 1) return;
        var label = svgEl("text", {
          x: x(index),
          y: height - margin.bottom + 22,
          "text-anchor": "middle",
          class: "user-metrics__tick"
        });
        label.textContent = formatShortDate(entry.publishedAt).slice(0, 7);
        svg.append(label);
      });
    }

    // Compute stacked upper/lower bounds for each band
    var lower = cumulative.map(function () { return 0; });
    var bandTops = {};
    STACK_SERIES.forEach(function (series, seriesIdx) {
      var upper = cumulative.map(function (entry, idx) {
        return lower[idx] + entry[series.key];
      });
      bandTops[series.key] = upper;

      if (cumulative.length > 1) {
        var topPts = upper.map(function (val, idx) { return x(idx) + " " + y(val); });
        var bottomPts = lower.slice().reverse().map(function (val, revIdx) {
          var idx = cumulative.length - 1 - revIdx;
          return x(idx) + " " + y(val);
        });
        svg.append(svgEl("path", {
          d: "M " + topPts.join(" L ") + " L " + bottomPts.join(" L ") + " Z",
          fill: series.color,
          "fill-opacity": "0.22",
          stroke: "none"
        }));
        svg.append(svgEl("path", {
          d: "M " + topPts.join(" L "),
          fill: "none",
          stroke: series.color,
          "stroke-width": seriesIdx === STACK_SERIES.length - 1 ? "2.2" : "1.5",
          "stroke-linejoin": "round",
          "stroke-linecap": "round"
        }));
      }
      lower = upper;
    });

    // End marker and total label
    var lastIndex = cumulative.length - 1;
    var topColor = STACK_SERIES[STACK_SERIES.length - 1].color;
    svg.append(svgEl("circle", {
      cx: x(lastIndex),
      cy: y(last.total),
      r: 5,
      fill: topColor,
      stroke: "var(--um-surface)",
      "stroke-width": "2"
    }));
    var endLabel = svgEl("text", {
      x: x(lastIndex) - 8,
      y: y(last.total) - 10,
      "text-anchor": "end",
      class: "user-metrics__end-label"
    });
    endLabel.textContent = formatNumber(last.total) + " downloads";
    svg.append(endLabel);

    // Crosshair & active dots
    var crosshair = svgEl("line", {
      y1: margin.top,
      y2: height - margin.bottom,
      class: "user-metrics__crosshair"
    });
    crosshair.style.display = "none";
    svg.append(crosshair);

    var hoverDots = {};
    STACK_SERIES.forEach(function (series) {
      var dot = svgEl("circle", {
        r: 4.5,
        fill: series.color,
        stroke: "var(--um-surface)",
        "stroke-width": "2"
      });
      dot.style.display = "none";
      dot.style.pointerEvents = "none";
      svg.append(dot);
      hoverDots[series.key] = dot;
    });

    figure.append(svg);
    figure.append(buildLegend("Stacked cumulative totals · linear scale"));

    var tooltip = buildTooltip(true);
    figure.append(tooltip.el);

    var focusIndex = lastIndex;

    function showIndex(index) {
      var entry = cumulative[index];
      var px = x(index);
      crosshair.setAttribute("x1", px);
      crosshair.setAttribute("x2", px);
      crosshair.style.display = "";

      STACK_SERIES.forEach(function (series) {
        hoverDots[series.key].setAttribute("cx", px);
        hoverDots[series.key].setAttribute("cy", y(bandTops[series.key][index]));
        hoverDots[series.key].style.display = "";
      });

      tooltip.title.textContent = entry.tag + " · " + formatShortDate(entry.publishedAt) +
        (index === lastIndex ? " (latest)" : "");
      tooltip.totalVal.textContent = formatNumber(entry.total);
      tooltip.totalLbl.textContent = "total (+" + formatNumber(entry.release.total) + ")";
      TOOLTIP_SERIES.forEach(function (series) {
        tooltip.valueNodes[series.key].textContent = formatNumber(entry[series.key]);
        tooltip.labelNodes[series.key].textContent = series.label +
          " (+" + formatNumber(entry.release[series.key]) + ")";
      });
      tooltip.el.style.display = "";
      positionTooltip(figure, tooltip.el, px, y(entry.total), width, height);
    }

    function hide() {
      crosshair.style.display = "none";
      STACK_SERIES.forEach(function (series) {
        hoverDots[series.key].style.display = "none";
      });
      tooltip.el.style.display = "none";
    }

    svg.addEventListener("pointermove", function (event) {
      var rect = svg.getBoundingClientRect();
      var px = ((event.clientX - rect.left) / rect.width) * width;
      var bestIdx = 0;
      var bestDist = Infinity;
      for (var i = 0; i < cumulative.length; i++) {
        var dist = Math.abs(x(i) - px);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      focusIndex = bestIdx;
      showIndex(focusIndex);
    });
    svg.addEventListener("pointerleave", hide);
    figure.addEventListener("focus", function () { showIndex(focusIndex); });
    figure.addEventListener("blur", hide);
    figure.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        focusIndex = event.key === "ArrowLeft"
          ? Math.max(0, focusIndex - 1)
          : Math.min(lastIndex, focusIndex + 1);
        showIndex(focusIndex);
      }
    });

    return figure;
  }

  function renderPerReleaseChart(releases) {
    var width = 760;
    var height = 340;
    var maxValue = releases.reduce(function (m, r) { return Math.max(m, r.total); }, 1);
    var step = niceStep(maxValue / 4);
    var yMax = Math.ceil(maxValue / step) * step;
    var margin = {
      top: 24,
      right: 20,
      bottom: 52,
      left: 16 + 8 * String(formatNumber(yMax)).length
    };
    var plotWidth = width - margin.left - margin.right;
    var plotHeight = height - margin.top - margin.bottom;
    var slotWidth = plotWidth / Math.max(releases.length, 1);
    var barWidth = Math.max(4, Math.min(24, slotWidth * 0.68));

    function slotCenter(index) {
      return margin.left + slotWidth * (index + 0.5);
    }

    function y(value) {
      return margin.top + plotHeight - (plotHeight * value) / (yMax || 1);
    }

    var figure = document.createElement("figure");
    figure.className = "user-metrics__chart app-downloads__chart";
    figure.setAttribute("tabindex", "0");
    figure.setAttribute(
      "aria-label",
      "Sciget App downloads per stable release by operating system (Windows, Linux, macOS) across " +
        releases.length + " releases. Release values are listed in the table below."
    );

    var svg = svgEl("svg", {
      viewBox: "0 0 " + width + " " + height,
      role: "img",
      "aria-hidden": "true"
    });

    // Horizontal gridlines & ticks
    for (var tickVal = 0; tickVal <= yMax; tickVal += step) {
      var py = y(tickVal);
      svg.append(svgEl("line", {
        x1: margin.left,
        x2: width - margin.right,
        y1: py,
        y2: py,
        class: tickVal === 0 ? "user-metrics__baseline" : "user-metrics__gridline"
      }));
      var yLabel = svgEl("text", {
        x: margin.left - 8,
        y: py + 4,
        "text-anchor": "end",
        class: "user-metrics__tick"
      });
      yLabel.textContent = formatNumber(tickVal);
      svg.append(yLabel);
    }

    // Active column highlight (behind bars)
    var highlight = svgEl("rect", {
      y: margin.top,
      width: Math.max(barWidth + 6, slotWidth),
      height: plotHeight,
      rx: "3",
      class: "app-downloads__bar-highlight"
    });
    highlight.style.display = "none";
    svg.append(highlight);

    var lastIndex = releases.length - 1;

    // Stacked bars
    releases.forEach(function (release, index) {
      var cx = slotCenter(index);
      var bx = cx - barWidth / 2;
      var isLatest = index === lastIndex;
      var cumulativeY = 0;
      var group = svgEl("g", {
        class: isLatest ? "app-downloads__bar app-downloads__bar--current" : "app-downloads__bar"
      });

      STACK_SERIES.forEach(function (series) {
        var val = Number(release[series.key] || 0);
        if (val <= 0) return;
        var yTop = y(cumulativeY + val);
        var yBot = y(cumulativeY);
        var h = Math.max(1, yBot - yTop);
        group.append(svgEl("rect", {
          x: bx,
          y: yTop,
          width: barWidth,
          height: h,
          fill: series.color
        }));
        cumulativeY += val;
      });

      if (isLatest && release.total > 0) {
        var totalTop = y(release.total);
        group.append(svgEl("rect", {
          x: bx,
          y: totalTop,
          width: barWidth,
          height: Math.max(1, y(0) - totalTop),
          fill: "none",
          stroke: "var(--um-ink-secondary)",
          "stroke-width": "1.2",
          "stroke-dasharray": "3 2"
        }));
      }

      svg.append(group);
    });

    // X ticks
    var stride = Math.max(1, Math.ceil(releases.length / 7));
    releases.forEach(function (release, index) {
      if (index % stride !== 0 && index !== lastIndex) return;
      if (index !== lastIndex && lastIndex - index < Math.ceil(stride / 2)) return;
      var px = slotCenter(index);
      var tagLabel = svgEl("text", {
        x: px,
        y: height - margin.bottom + 20,
        "text-anchor": "middle",
        class: "user-metrics__tick"
      });
      tagLabel.textContent = release.tag;
      svg.append(tagLabel);

      var dateLabel = svgEl("text", {
        x: px,
        y: height - margin.bottom + 35,
        "text-anchor": "middle",
        class: "user-metrics__tick app-downloads__subtick"
      });
      dateLabel.textContent = formatShortDate(release.publishedAt).slice(0, 7);
      svg.append(dateLabel);
    });

    figure.append(svg);
    figure.append(buildLegend("Latest release (dashed) is still accumulating downloads"));

    var tooltip = buildTooltip(false);
    figure.append(tooltip.el);

    var focusIndex = lastIndex;

    function showIndex(index) {
      var release = releases[index];
      var cx = slotCenter(index);
      var highlightW = Math.max(barWidth + 6, slotWidth);
      highlight.setAttribute("x", cx - highlightW / 2);
      highlight.style.display = "";

      tooltip.title.textContent = release.tag + " · " + formatShortDate(release.publishedAt) +
        (index === lastIndex ? " (latest · in progress)" : "");
      tooltip.totalVal.textContent = formatNumber(release.total);
      tooltip.totalLbl.textContent = "downloads";
      TOOLTIP_SERIES.forEach(function (series) {
        tooltip.valueNodes[series.key].textContent = formatNumber(release[series.key]);
        tooltip.labelNodes[series.key].textContent = series.label;
      });
      tooltip.el.style.display = "";
      positionTooltip(figure, tooltip.el, cx, y(release.total), width, height);
    }

    function hide() {
      highlight.style.display = "none";
      tooltip.el.style.display = "none";
    }

    svg.addEventListener("pointermove", function (event) {
      var rect = svg.getBoundingClientRect();
      var px = ((event.clientX - rect.left) / rect.width) * width;
      var index = Math.floor((px - margin.left) / slotWidth);
      focusIndex = Math.min(lastIndex, Math.max(0, index));
      showIndex(focusIndex);
    });
    svg.addEventListener("pointerleave", hide);
    figure.addEventListener("focus", function () { showIndex(focusIndex); });
    figure.addEventListener("blur", hide);
    figure.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        focusIndex = event.key === "ArrowLeft"
          ? Math.max(0, focusIndex - 1)
          : Math.min(lastIndex, focusIndex + 1);
        showIndex(focusIndex);
      }
    });

    return figure;
  }

  function renderTable(cumulative) {
    var details = document.createElement("details");
    var summary = document.createElement("summary");
    summary.textContent = "Downloads per release (table)";
    details.append(summary);

    var wrapper = document.createElement("div");
    wrapper.className = "user-metrics__table-wrapper";

    var table = document.createElement("table");
    table.className = "user-metrics__table td-initial";

    var head = document.createElement("thead");
    var headRow = document.createElement("tr");
    ["Release", "Published", "Windows", "Linux", "macOS", "Release total", "Cumulative"].forEach(function (text, index) {
      var th = document.createElement("th");
      th.textContent = text;
      th.scope = "col";
      if (index >= 2) {
        th.className = "user-metrics__num";
      }
      headRow.append(th);
    });
    head.append(headRow);
    table.append(head);

    var body = document.createElement("tbody");
    var latestIndex = cumulative.length - 1;
    cumulative.slice().reverse().forEach(function (entry, revIdx) {
      var isLatest = revIdx === 0 && latestIndex >= 0;
      var r = entry.release;
      var row = document.createElement("tr");
      var tagCell = document.createElement("th");
      tagCell.scope = "row";
      tagCell.textContent = r.tag + (isLatest ? " (latest)" : "");
      row.append(tagCell);

      var dateCell = document.createElement("td");
      dateCell.textContent = formatShortDate(r.publishedAt);
      row.append(dateCell);

      [r.windows, r.linux, r.macos, r.total, entry.total].forEach(function (val) {
        var td = document.createElement("td");
        td.className = "user-metrics__num";
        td.textContent = formatNumber(val);
        row.append(td);
      });
      body.append(row);
    });
    table.append(body);
    wrapper.append(table);
    details.append(wrapper);
    return details;
  }

  function render(block, data, blockIndex) {
    if (!data || data.unavailable || !Array.isArray(data.releases) || !data.releases.length) {
      renderStatus(block, "App download metrics are not available right now.");
      return;
    }

    var cumulative = computeCumulative(data.releases);
    block.textContent = "";

    var summary = document.createElement("div");
    summary.className = "uptime-metrics__summary";
    addMetric(summary, formatNumber(data.totals.all), "platform downloads");
    addMetric(summary, formatNumber(data.releases.length), "stable releases");
    addMetric(summary, formatNumber(data.totals.macos), "macOS (DMG + ZIP)", "#22c55e");
    addMetric(summary, formatNumber(data.totals.linux), "Linux (DEB + RPM)", "#e6833a");
    addMetric(summary, formatNumber(data.totals.windows), "Windows (EXE)", "#3b82f6");
    block.append(summary);

    var details = document.createElement("p");
    details.className = "user-metrics__details";
    details.textContent = "Source: GitHub Releases (" + (data.repo || "scigetorg/neurodesk-app") +
      ") · stable releases only, metadata assets excluded";
    var updated = formatDate(data.generatedAt);
    if (updated) {
      details.textContent += " · updated " + updated;
    }
    block.append(details);

    var views = [
      { id: "cumulative", label: "Cumulative", renderChart: function () { return renderCumulativeChart(cumulative); } },
      { id: "per-release", label: "Per release", renderChart: function () { return renderPerReleaseChart(data.releases); } }
    ];

    var panelId = "app-downloads-panel-" + blockIndex;
    var tabs = document.createElement("div");
    tabs.className = "user-metrics__tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "App download chart view");

    var panel = document.createElement("div");
    panel.id = panelId;
    panel.className = "user-metrics__panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("tabindex", "0");

    var buttons = [];

    function activateView(index, focusTab) {
      var view = views[index];
      if (!view) return;
      buttons.forEach(function (other, otherIndex) {
        var isSelected = otherIndex === index;
        other.classList.toggle("ab-domain-btn--active", isSelected);
        other.setAttribute("aria-selected", isSelected ? "true" : "false");
        other.setAttribute("tabindex", isSelected ? "0" : "-1");
      });
      panel.setAttribute("aria-labelledby", buttons[index].id);
      panel.textContent = "";
      panel.append(view.renderChart());
      if (focusTab) {
        buttons[index].focus();
      }
    }

    views.forEach(function (view, index) {
      var isInitial = index === 0;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.id = "app-downloads-tab-" + blockIndex + "-" + view.id;
      btn.className = "ab-domain-btn" + (isInitial ? " ab-domain-btn--active" : "");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", isInitial ? "true" : "false");
      btn.setAttribute("aria-controls", panelId);
      btn.setAttribute("tabindex", isInitial ? "0" : "-1");
      btn.textContent = view.label;

      btn.addEventListener("click", function () {
        activateView(index, false);
      });
      btn.addEventListener("keydown", function (event) {
        var nextIndex = null;
        if (event.key === "ArrowRight") {
          nextIndex = (index + 1) % views.length;
        } else if (event.key === "ArrowLeft") {
          nextIndex = (index - 1 + views.length) % views.length;
        } else if (event.key === "Home") {
          nextIndex = 0;
        } else if (event.key === "End") {
          nextIndex = views.length - 1;
        }
        if (nextIndex !== null) {
          event.preventDefault();
          activateView(nextIndex, true);
        }
      });

      buttons.push(btn);
      tabs.append(btn);
    });

    block.append(tabs, panel, renderTable(cumulative));
    activateView(0, false);
  }

  function nextLinkUrl(linkHeader) {
    if (!linkHeader) return null;
    var parts = linkHeader.split(",");
    for (var i = 0; i < parts.length; i++) {
      var segments = parts[i].split(";").map(function (s) { return s.trim(); });
      if (segments.length < 2 || segments.slice(1).indexOf('rel="next"') === -1) {
        continue;
      }
      var target = segments[0];
      if (target.startsWith("<") && target.endsWith(">")) {
        try {
          var parsed = new URL(target.slice(1, -1));
          if (
            parsed.origin === "https://api.github.com" &&
            !parsed.username &&
            !parsed.password
          ) {
            return parsed.href;
          }
        } catch (e) {
          return null;
        }
      }
    }
    return null;
  }

  function fetchLiveReleases(repo) {
    var all = [];
    var maxPages = 10;

    function fetchPage(url, pageCount) {
      return fetch(url, {
        credentials: "omit",
        headers: { Accept: "application/vnd.github+json" }
      }).then(function (res) {
        if (!res.ok) throw new Error("GitHub API returned " + res.status);
        var nextUrl = pageCount + 1 < maxPages ? nextLinkUrl(res.headers.get("link")) : null;
        return res.json().then(function (pageData) {
          if (!Array.isArray(pageData)) {
            throw new Error("GitHub API returned non-array releases payload");
          }
          all = all.concat(pageData);
          if (nextUrl) {
            return fetchPage(nextUrl, pageCount + 1);
          }
          return summarizeRawReleases(all, repo);
        });
      });
    }

    return fetchPage("https://api.github.com/repos/" + repo + "/releases?per_page=100", 0);
  }

  var blocks = document.querySelectorAll("[data-app-downloads-url]");
  if (!blocks.length) return;

  var primaryUrl = blocks[0].dataset.appDownloadsUrl;
  var fallbackRepo = blocks[0].dataset.appDownloadsRepo || "scigetorg/neurodesk-app";

  fetch(primaryUrl, { credentials: "same-origin" })
    .then(function (response) {
      if (!response.ok) throw new Error("App downloads request failed: " + response.status);
      return response.json();
    })
    .then(function (data) {
      if (data && !data.unavailable && Array.isArray(data.releases) && data.releases.length) {
        return data;
      }
      return fetchLiveReleases(fallbackRepo);
    })
    .catch(function () {
      return fetchLiveReleases(fallbackRepo);
    })
    .then(function (data) {
      blocks.forEach(function (block, blockIndex) {
        render(block, data, blockIndex);
      });
    })
    .catch(function () {
      blocks.forEach(function (block) {
        renderStatus(block, "App download metrics could not be loaded.");
      });
    });
}());
