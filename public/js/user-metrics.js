(function () {
  var SVG_NS = "http://www.w3.org/2000/svg";
  var MONTH_NAMES = ["January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"];
  var MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function formatNumber(value) {
    return new Intl.NumberFormat().format(Number(value || 0));
  }

  function monthLabel(month, short) {
    var parts = month.split("-");
    var names = short ? MONTH_SHORT : MONTH_NAMES;
    var name = names[Number(parts[1]) - 1] || parts[1];
    return name + " " + parts[0];
  }

  function formatDate(value) {
    if (!value) {
      return "";
    }
    var date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return "";
    }
    return date.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC"
    });
  }

  function svgEl(name, attrs) {
    var el = document.createElementNS(SVG_NS, name);
    Object.keys(attrs || {}).forEach(function (key) {
      el.setAttribute(key, attrs[key]);
    });
    return el;
  }

  function niceStep(rough) {
    var magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
    var candidates = [1, 2, 2.5, 5, 10];
    for (var i = 0; i < candidates.length; i++) {
      if (candidates[i] * magnitude >= rough) {
        return candidates[i] * magnitude;
      }
    }
    return 10 * magnitude;
  }

  function renderNotice(block, isFallback) {
    if (!isFallback || !block.dataset.userMetricsFallbackNotice) {
      return null;
    }
    var notice = document.createElement("p");
    notice.className = "user-metrics__notice";
    notice.textContent = block.dataset.userMetricsFallbackNotice;
    return notice;
  }

  function renderSummary(data, value, labelText, sourceSuffix) {
    var summary = document.createElement("div");
    summary.className = "user-metrics__summary";

    var metric = document.createElement("span");
    metric.className = "user-metrics__metric";
    var number = document.createElement("strong");
    number.textContent = formatNumber(value);
    var label = document.createElement("span");
    label.textContent = labelText;
    metric.append(number, label);
    summary.append(metric);

    var details = document.createElement("span");
    details.className = "user-metrics__details";
    details.textContent = "Source: " + (data.source || "Google Analytics") + (sourceSuffix || "");
    var generatedAt = formatDate(data.generatedAt);
    if (generatedAt) {
      details.textContent += " · updated " + generatedAt;
    }
    summary.append(details);
    return summary;
  }

  function renderChart(months, platformLabel) {
    var width = 720;
    var height = 320;
    var margin = { top: 24, right: 20, bottom: 34, left: 8 };
    var maxValue = months[months.length - 1].cumulativeUsers;
    var step = niceStep(Math.max(maxValue, 1) / 4);
    var yMax = Math.ceil(maxValue / step) * step;

    // Left margin grows with the widest y tick label.
    margin.left = 16 + 8 * String(formatNumber(yMax)).length;

    var plotWidth = width - margin.left - margin.right;
    var plotHeight = height - margin.top - margin.bottom;

    function x(index) {
      return months.length > 1
        ? margin.left + (plotWidth * index) / (months.length - 1)
        : margin.left + plotWidth / 2;
    }
    function y(value) {
      return margin.top + plotHeight - (plotHeight * value) / yMax;
    }

    var figure = document.createElement("figure");
    figure.className = "user-metrics__chart";
    figure.setAttribute("tabindex", "0");
    figure.setAttribute(
      "aria-label",
      "Cumulative " + platformLabel + " users over time, reaching " +
        formatNumber(maxValue) + " in " + monthLabel(months[months.length - 1].month) +
        ". Monthly values are in the table below."
    );

    var svg = svgEl("svg", {
      viewBox: "0 0 " + width + " " + height,
      role: "img",
      "aria-hidden": "true"
    });

    // Horizontal gridlines with y tick labels.
    for (var value = 0; value <= yMax; value += step) {
      svg.append(svgEl("line", {
        x1: margin.left, x2: width - margin.right,
        y1: y(value), y2: y(value),
        class: value === 0 ? "user-metrics__baseline" : "user-metrics__gridline"
      }));
      var tick = svgEl("text", {
        x: margin.left - 8, y: y(value) + 4,
        "text-anchor": "end",
        class: "user-metrics__tick"
      });
      tick.textContent = formatNumber(value);
      svg.append(tick);
    }

    // X ticks: each January when the range spans years, otherwise evenly spaced.
    var spansYears = months.length >= 20;
    var stride = Math.max(1, Math.ceil(months.length / 8));
    months.forEach(function (entry, index) {
      var parts = entry.month.split("-");
      var isTick = spansYears ? parts[1] === "01" : index % stride === 0;
      if (!isTick) {
        return;
      }
      var label = svgEl("text", {
        x: x(index), y: height - margin.bottom + 22,
        "text-anchor": "middle",
        class: "user-metrics__tick"
      });
      label.textContent = spansYears
        ? parts[0]
        : MONTH_SHORT[Number(parts[1]) - 1] + " " + parts[0].slice(2);
      svg.append(label);
    });

    var linePoints = months.map(function (entry, index) {
      return x(index) + " " + y(entry.cumulativeUsers);
    });
    svg.append(svgEl("path", {
      d: "M " + linePoints.join(" L ") +
        " L " + x(months.length - 1) + " " + y(0) +
        " L " + x(0) + " " + y(0) + " Z",
      class: "user-metrics__area"
    }));
    svg.append(svgEl("path", {
      d: "M " + linePoints.join(" L "),
      class: "user-metrics__line"
    }));

    // Crosshair (hidden until hover) and end marker with a surface ring.
    var crosshair = svgEl("line", {
      y1: margin.top, y2: height - margin.bottom,
      class: "user-metrics__crosshair"
    });
    crosshair.style.display = "none";
    svg.append(crosshair);

    var hoverDot = svgEl("circle", { r: 5, class: "user-metrics__dot" });
    hoverDot.style.display = "none";
    svg.append(hoverDot);

    var lastIndex = months.length - 1;
    svg.append(svgEl("circle", {
      cx: x(lastIndex), cy: y(maxValue), r: 5,
      class: "user-metrics__dot"
    }));
    var endLabel = svgEl("text", {
      x: x(lastIndex) - 8, y: y(maxValue) - 10,
      "text-anchor": "end",
      class: "user-metrics__end-label"
    });
    endLabel.textContent = formatNumber(maxValue) + " users";
    svg.append(endLabel);

    figure.append(svg);

    // Tooltip: month heading, then value-first rows.
    var tooltip = document.createElement("div");
    tooltip.className = "user-metrics__tooltip";
    tooltip.style.display = "none";
    var tooltipTitle = document.createElement("div");
    tooltipTitle.className = "user-metrics__tooltip-title";
    var cumulativeRow = document.createElement("div");
    cumulativeRow.className = "user-metrics__tooltip-row";
    var cumulativeKey = document.createElement("span");
    cumulativeKey.className = "user-metrics__tooltip-key";
    var cumulativeValue = document.createElement("strong");
    var cumulativeLabel = document.createElement("span");
    cumulativeLabel.textContent = "users total";
    cumulativeRow.append(cumulativeKey, cumulativeValue, cumulativeLabel);
    var newRow = document.createElement("div");
    newRow.className = "user-metrics__tooltip-row";
    var newKey = document.createElement("span");
    newKey.className = "user-metrics__tooltip-key user-metrics__tooltip-key--blank";
    var newValue = document.createElement("strong");
    var newLabel = document.createElement("span");
    newLabel.textContent = "new that month";
    newRow.append(newKey, newValue, newLabel);
    tooltip.append(tooltipTitle, cumulativeRow, newRow);
    figure.append(tooltip);

    function showIndex(index) {
      var entry = months[index];
      var px = x(index);
      crosshair.setAttribute("x1", px);
      crosshair.setAttribute("x2", px);
      crosshair.style.display = "";
      hoverDot.setAttribute("cx", px);
      hoverDot.setAttribute("cy", y(entry.cumulativeUsers));
      hoverDot.style.display = "";

      tooltipTitle.textContent = monthLabel(entry.month);
      cumulativeValue.textContent = formatNumber(entry.cumulativeUsers);
      newValue.textContent = formatNumber(entry.newUsers);
      tooltip.style.display = "";

      var rect = figure.getBoundingClientRect();
      var scale = rect.width / width;
      var left = px * scale + 12;
      if (left + tooltip.offsetWidth + 8 > rect.width) {
        left = px * scale - tooltip.offsetWidth - 12;
      }
      tooltip.style.left = Math.max(0, left) + "px";
      tooltip.style.top = Math.max(0, y(entry.cumulativeUsers) * scale - 8) + "px";
    }

    function hide() {
      crosshair.style.display = "none";
      hoverDot.style.display = "none";
      tooltip.style.display = "none";
    }

    var focusIndex = lastIndex;
    svg.addEventListener("pointermove", function (event) {
      var rect = svg.getBoundingClientRect();
      var px = ((event.clientX - rect.left) / rect.width) * width;
      var ratio = (px - margin.left) / (plotWidth || 1);
      var index = Math.round(ratio * (months.length - 1));
      focusIndex = Math.min(months.length - 1, Math.max(0, index));
      showIndex(focusIndex);
    });
    svg.addEventListener("pointerleave", hide);
    figure.addEventListener("focus", function () {
      showIndex(focusIndex);
    });
    figure.addEventListener("blur", hide);
    figure.addEventListener("keydown", function (event) {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        focusIndex = event.key === "ArrowLeft"
          ? Math.max(0, focusIndex - 1)
          : Math.min(months.length - 1, focusIndex + 1);
        showIndex(focusIndex);
      }
    });

    return figure;
  }

  // Ramp steps are CSS custom properties so each theme can supply its own.
  var MAP_RAMP = [0, 1, 2, 3, 4].map(function (i) {
    return "var(--um-map-" + i + ")";
  });

  function binThresholds(values) {
    var max = values.reduce(function (a, b) { return Math.max(a, b); }, 0);
    var thresholds = [];
    for (var edge = 10; edge <= max; edge *= 10) {
      thresholds.push(edge);
    }
    return thresholds.slice(Math.max(0, thresholds.length - (MAP_RAMP.length - 1)));
  }

  function binIndex(value, thresholds) {
    for (var i = 0; i < thresholds.length; i++) {
      if (value < thresholds[i]) {
        return i;
      }
    }
    return thresholds.length;
  }

  function legendItem(color, text, isSwatchOutlined) {
    var item = document.createElement("span");
    item.className = "user-metrics__legend-item";
    var swatch = document.createElement("span");
    swatch.className = "user-metrics__legend-swatch" +
      (isSwatchOutlined ? " user-metrics__legend-swatch--nodata" : "");
    swatch.style.background = color;
    var label = document.createElement("span");
    label.textContent = text;
    item.append(swatch, label);
    return item;
  }

  function renderMapInto(figure, svgText, countries, scope) {
    var doc = new DOMParser().parseFromString(svgText, "image/svg+xml");
    var sourceSvg = doc.documentElement;
    if (!sourceSvg || sourceSvg.nodeName !== "svg") {
      throw new Error("Invalid map SVG");
    }

    var svg = svgEl("svg", {
      class: "user-metrics__map-svg",
      "aria-hidden": "true"
    });
    var viewBox = sourceSvg.getAttribute("viewBox");
    if (viewBox) {
      svg.setAttribute("viewBox", viewBox);
    }

    var byCode = new Map(countries.map(function (entry) {
      return [entry.code.toLowerCase(), entry];
    }));
    var thresholds = binThresholds(countries.map(function (entry) {
      return entry.users;
    }));

    sourceSvg.querySelectorAll("path[id]").forEach(function (sourcePath) {
      var id = sourcePath.getAttribute("id") || "";
      var d = sourcePath.getAttribute("d") || "";
      if (!/^[a-z0-9_-]{1,16}$/i.test(id) || !d) {
        return;
      }
      var path = svgEl("path", { id: id, d: d });
      var ariaLabel = sourcePath.getAttribute("aria-label");
      if (ariaLabel) {
        path.setAttribute("aria-label", ariaLabel);
      }
      var nameAttr = sourcePath.getAttribute("name");
      if (nameAttr) {
        path.setAttribute("name", nameAttr);
      }
      var entry = byCode.get(id.toLowerCase());
      if (entry) {
        path.style.fill = MAP_RAMP[binIndex(entry.users, thresholds)];
      }
      svg.append(path);
    });

    figure.textContent = "";
    var caption = document.createElement("figcaption");
    caption.className = "user-metrics__map-caption";
    caption.textContent = scope.caption;
    figure.append(caption, svg);

    // Legend: one swatch per bin range, plus the no-data fill.
    var maxUsers = countries.reduce(function (max, entry) {
      return Math.max(max, entry.users);
    }, 0);
    var legend = document.createElement("div");
    legend.className = "user-metrics__legend";
    var lower = 1;
    for (var i = 0; i <= thresholds.length; i++) {
      var upper = i < thresholds.length ? thresholds[i] - 1 : maxUsers;
      if (upper < lower) {
        continue;
      }
      legend.append(legendItem(
        MAP_RAMP[i],
        lower === upper ? formatNumber(lower) : formatNumber(lower) + "–" + formatNumber(upper)
      ));
      lower = upper + 1;
    }
    legend.append(legendItem("transparent", "No data", true));
    figure.append(legend);

    var tooltip = document.createElement("div");
    tooltip.className = "user-metrics__tooltip";
    tooltip.style.display = "none";
    var tooltipTitle = document.createElement("div");
    tooltipTitle.className = "user-metrics__tooltip-title";
    var row = document.createElement("div");
    row.className = "user-metrics__tooltip-row";
    var value = document.createElement("strong");
    var label = document.createElement("span");
    row.append(value, label);
    tooltip.append(tooltipTitle, row);
    figure.append(tooltip);

    var hovered = null;
    function clearHover() {
      if (hovered) {
        hovered.classList.remove("user-metrics__country--hover");
        hovered = null;
      }
      tooltip.style.display = "none";
    }
    svg.addEventListener("pointermove", function (event) {
      var path = event.target.closest ? event.target.closest("path[id]") : null;
      if (!path) {
        clearHover();
        return;
      }
      if (hovered !== path) {
        if (hovered) {
          hovered.classList.remove("user-metrics__country--hover");
        }
        hovered = path;
        hovered.classList.add("user-metrics__country--hover");
      }
      var entry = byCode.get(path.id.toLowerCase());
      tooltipTitle.textContent = (entry && entry.name) ||
        path.getAttribute("aria-label") || path.getAttribute("name") || path.id.toUpperCase();
      value.textContent = entry ? formatNumber(entry.users) : "0";
      label.textContent = entry ? "users" : "recorded users";
      tooltip.style.display = "";
      var rect = figure.getBoundingClientRect();
      var left = event.clientX - rect.left + 14;
      if (left + tooltip.offsetWidth + 8 > rect.width) {
        left = event.clientX - rect.left - tooltip.offsetWidth - 14;
      }
      tooltip.style.left = Math.max(0, left) + "px";
      tooltip.style.top = (event.clientY - rect.top - tooltip.offsetHeight - 10) + "px";
    });
    svg.addEventListener("pointerleave", clearHover);
  }

  var mapCache = new Map();
  function fetchMapSvg(mapUrl) {
    var resolved;
    try {
      resolved = new URL(mapUrl, window.location.origin);
    } catch (e) {
      return Promise.reject(new Error("Invalid map URL"));
    }
    if (resolved.origin !== window.location.origin) {
      return Promise.reject(new Error("Map URL must be same-origin"));
    }
    var href = resolved.href;
    if (!mapCache.has(href)) {
      mapCache.set(
        href,
        fetch(href, { credentials: "same-origin" }).then(function (response) {
          if (!response.ok) {
            throw new Error("Map request failed: " + response.status);
          }
          return response.text();
        })
      );
    }
    return mapCache.get(href);
  }

  function renderMap(countries, mapUrl, scope) {
    var section = document.createElement("div");
    section.className = "user-metrics__map";

    var figure = document.createElement("figure");
    figure.className = "user-metrics__map-figure";
    figure.setAttribute("aria-label", scope.ariaLabel);
    var status = document.createElement("span");
    status.className = "user-metrics__status";
    status.textContent = "Loading map...";
    figure.append(status);
    section.append(figure);

    var details = document.createElement("details");
    var summary = document.createElement("summary");
    summary.textContent = scope.tableSummary;
    details.append(summary);
    var wrapper = document.createElement("div");
    wrapper.className = "user-metrics__table-wrapper";
    var table = document.createElement("table");
    table.className = "user-metrics__table td-initial";
    var head = document.createElement("thead");
    var headRow = document.createElement("tr");
    ["Country", "Users"].forEach(function (text, index) {
      var th = document.createElement("th");
      th.textContent = text;
      th.scope = "col";
      if (index > 0) {
        th.className = "user-metrics__num";
      }
      headRow.append(th);
    });
    head.append(headRow);
    table.append(head);
    var body = document.createElement("tbody");
    countries.forEach(function (entry) {
      var tr = document.createElement("tr");
      var nameCell = document.createElement("th");
      nameCell.scope = "row";
      nameCell.textContent = entry.name;
      var usersCell = document.createElement("td");
      usersCell.className = "user-metrics__num";
      usersCell.textContent = formatNumber(entry.users);
      tr.append(nameCell, usersCell);
      body.append(tr);
    });
    table.append(body);
    wrapper.append(table);
    details.append(wrapper);
    section.append(details);

    fetchMapSvg(mapUrl)
      .then(function (svgText) {
        renderMapInto(figure, svgText, countries, scope);
      })
      .catch(function () {
        status.textContent = "The map could not be loaded.";
      });

    return section;
  }

  function renderTable(months, currentMonthKey) {
    var wrapper = document.createElement("div");
    wrapper.className = "user-metrics__table-wrapper";

    var table = document.createElement("table");
    table.className = "user-metrics__table td-initial";

    var caption = document.createElement("caption");
    caption.textContent = "New users acquired each month";
    table.append(caption);

    var head = document.createElement("thead");
    var headRow = document.createElement("tr");
    ["Month", "New users", "Cumulative users"].forEach(function (text, index) {
      var th = document.createElement("th");
      th.textContent = text;
      th.scope = "col";
      if (index > 0) {
        th.className = "user-metrics__num";
      }
      headRow.append(th);
    });
    head.append(headRow);
    table.append(head);

    var body = document.createElement("tbody");
    months.slice().reverse().forEach(function (entry) {
      var row = document.createElement("tr");
      var monthCell = document.createElement("th");
      monthCell.scope = "row";
      monthCell.textContent = monthLabel(entry.month) +
        (entry.month === currentMonthKey ? " (in progress)" : "");
      var newCell = document.createElement("td");
      newCell.className = "user-metrics__num";
      newCell.textContent = formatNumber(entry.newUsers);
      var cumulativeCell = document.createElement("td");
      cumulativeCell.className = "user-metrics__num";
      cumulativeCell.textContent = formatNumber(entry.cumulativeUsers);
      row.append(monthCell, newCell, cumulativeCell);
      body.append(row);
    });
    table.append(body);
    wrapper.append(table);
    return wrapper;
  }

  function renderStatus(container, message) {
    container.textContent = "";
    var status = document.createElement("span");
    status.className = "user-metrics__status";
    status.textContent = message;
    container.append(status);
  }

  function buildScopes(data, isPeriod, isFallback) {
    if (isFallback || !data || !data.sources || !data.sources.sciget || !data.sources.neurodesk) {
      return null;
    }
    var sciget = data.sources.sciget;
    var neurodesk = data.sources.neurodesk;
    var baseSource = data.source || "Google Analytics 4";
    var basePeriodDays = data.periodDays || 30;
    return [
      {
        id: "combined",
        label: "Combined",
        count: isPeriod ? data.periodUsers : data.totalUsers,
        data: data,
        platformLabel: "SCIGET and Neurodesk",
        sourceSuffix: " (sciget.org + neurodesk.org)",
        periodUnit: "combined users",
        totalUnit: "combined users to date",
        periodMapCaption: "Combined users by country",
        allTimeMapCaption: "Cumulative combined users by country",
        note: "Combined totals sum separate GA4 properties for sciget.org and neurodesk.org; visitors active on both sites may be counted in each."
      },
      {
        id: "sciget",
        label: sciget.label || "sciget.org",
        count: isPeriod ? sciget.periodUsers : sciget.totalUsers,
        data: {
          source: baseSource,
          periodDays: basePeriodDays,
          generatedAt: sciget.generatedAt || data.generatedAt,
          totalUsers: sciget.totalUsers,
          periodUsers: sciget.periodUsers,
          months: sciget.months,
          countries: sciget.countries,
          periodCountries: sciget.periodCountries
        },
        platformLabel: "SCIGET",
        sourceSuffix: " (sciget.org)",
        periodUnit: "sciget.org users",
        totalUnit: "sciget.org users to date",
        periodMapCaption: "sciget.org users by country",
        allTimeMapCaption: "Cumulative sciget.org users by country"
      },
      {
        id: "neurodesk",
        label: neurodesk.label || "neurodesk.org",
        count: isPeriod ? neurodesk.periodUsers : neurodesk.totalUsers,
        data: {
          source: baseSource,
          periodDays: basePeriodDays,
          generatedAt: neurodesk.generatedAt || data.generatedAt,
          totalUsers: neurodesk.totalUsers,
          periodUsers: neurodesk.periodUsers,
          months: neurodesk.months,
          countries: neurodesk.countries,
          periodCountries: neurodesk.periodCountries
        },
        platformLabel: "Neurodesk",
        sourceSuffix: " (neurodesk.org)",
        periodUnit: "neurodesk.org users",
        totalUnit: "neurodesk.org users to date",
        periodMapCaption: "neurodesk.org users by country",
        allTimeMapCaption: "Cumulative neurodesk.org users by country"
      }
    ];
  }

  function renderPeriodContent(container, mapUrl, scope) {
    var data = scope.data;
    var countries = data.periodCountries;
    if (data.unavailable || !Array.isArray(countries) || !countries.length || !mapUrl) {
      renderStatus(container, "Recent user locations are not available for this view.");
      return;
    }
    var periodDays = data.periodDays || 30;
    container.textContent = "";
    container.append(
      renderSummary(
        data,
        data.periodUsers,
        scope.periodUnit + " in the last " + periodDays + " days",
        scope.sourceSuffix
      )
    );
    if (scope.note) {
      var note = document.createElement("p");
      note.className = "user-metrics__details";
      note.textContent = scope.note;
      container.append(note);
    }
    container.append(
      renderMap(countries, mapUrl, {
        caption: scope.periodMapCaption + " (last " + periodDays + " days)",
        ariaLabel: "World map of " + scope.platformLabel + " users by country during the last " + periodDays +
          " days. Values are listed in the table below the map.",
        tableSummary: "Users by country, last " + periodDays + " days (table)"
      })
    );
  }

  function renderAllTimeContent(container, mapUrl, scope) {
    var data = scope.data;
    if (data.unavailable || !Array.isArray(data.months) || !data.months.length) {
      renderStatus(container, "User statistics are not available for this view.");
      return;
    }
    var currentMonthKey = String(data.generatedAt || "").slice(0, 7);
    container.textContent = "";
    container.append(
      renderSummary(
        data,
        data.totalUsers,
        scope.totalUnit,
        scope.sourceSuffix
      )
    );
    if (scope.note) {
      var note = document.createElement("p");
      note.className = "user-metrics__details";
      note.textContent = scope.note;
      container.append(note);
    }
    container.append(renderChart(data.months, scope.platformLabel));
    if (Array.isArray(data.countries) && data.countries.length && mapUrl) {
      container.append(renderMap(data.countries, mapUrl, {
        caption: scope.allTimeMapCaption + " (all time)",
        ariaLabel: "World map of cumulative " + scope.platformLabel + " users by country since tracking began. " +
          "Values are listed in the table below the map.",
        tableSummary: "Cumulative users by country (table)"
      }));
    }
    container.append(renderTable(data.months, currentMonthKey));
  }

  function renderWithTabs(block, scopes, isPeriod, blockIndex) {
    block.textContent = "";

    var panelId = "user-metrics-panel-" + blockIndex;
    var tabs = document.createElement("div");
    tabs.className = "user-metrics__tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Analytics properties");

    var panel = document.createElement("div");
    panel.id = panelId;
    panel.className = "user-metrics__panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("tabindex", "0");

    var buttons = [];
    var mapUrl = block.dataset.userMetricsMap || "";

    function activateScope(index, focusTab) {
      var scope = scopes[index];
      if (!scope) {
        return;
      }
      buttons.forEach(function (other, otherIndex) {
        var isSelected = otherIndex === index;
        other.classList.toggle("ab-domain-btn--active", isSelected);
        other.setAttribute("aria-selected", isSelected ? "true" : "false");
        other.setAttribute("tabindex", isSelected ? "0" : "-1");
      });
      panel.setAttribute("aria-labelledby", buttons[index].id);
      if (isPeriod) {
        renderPeriodContent(panel, mapUrl, scope);
      } else {
        renderAllTimeContent(panel, mapUrl, scope);
      }
      if (focusTab) {
        buttons[index].focus();
      }
    }

    scopes.forEach(function (scope, index) {
      var isInitial = index === 0;
      var btn = document.createElement("button");
      btn.type = "button";
      btn.id = "user-metrics-tab-" + blockIndex + "-" + scope.id;
      btn.className = "ab-domain-btn" + (isInitial ? " ab-domain-btn--active" : "");
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", isInitial ? "true" : "false");
      btn.setAttribute("aria-controls", panelId);
      btn.setAttribute("tabindex", isInitial ? "0" : "-1");
      btn.dataset.metricsScope = scope.id;

      var label = document.createElement("span");
      label.textContent = scope.label;
      btn.append(label);

      var count = document.createElement("span");
      count.className = "ab-domain-count";
      count.textContent = formatNumber(scope.count);
      btn.append(count);

      btn.addEventListener("click", function () {
        activateScope(index, false);
      });

      btn.addEventListener("keydown", function (event) {
        var nextIndex = null;
        if (event.key === "ArrowRight") {
          nextIndex = (index + 1) % scopes.length;
        } else if (event.key === "ArrowLeft") {
          nextIndex = (index - 1 + scopes.length) % scopes.length;
        } else if (event.key === "Home") {
          nextIndex = 0;
        } else if (event.key === "End") {
          nextIndex = scopes.length - 1;
        }
        if (nextIndex !== null) {
          event.preventDefault();
          activateScope(nextIndex, true);
        }
      });

      buttons.push(btn);
      tabs.append(btn);
    });

    block.append(tabs, panel);
    activateScope(0, false);
  }

  function render(block, data, isFallback, blockIndex) {
    var isPeriod = block.dataset.userMetricsView === "period";
    var scopes = buildScopes(data, isPeriod, isFallback);
    if (scopes) {
      renderWithTabs(block, scopes, isPeriod, blockIndex);
      return;
    }

    var singleScope = {
      data: data,
      platformLabel: isFallback ? "Neurodesk ecosystem" : "SCIGET",
      sourceSuffix: isFallback ? " (neurodesk.org)" : "",
      periodUnit: isFallback ? "Neurodesk ecosystem users" : "users",
      totalUnit: isFallback ? "Neurodesk ecosystem users to date" : "users to date",
      periodMapCaption: isFallback ? "Neurodesk ecosystem users by country" : "Users by country",
      allTimeMapCaption: isFallback ? "Cumulative Neurodesk ecosystem users by country" : "Cumulative users by country"
    };

    var mapUrl = block.dataset.userMetricsMap || "";
    var notice = renderNotice(block, isFallback);
    if (isPeriod) {
      renderPeriodContent(block, mapUrl, singleScope);
    } else {
      renderAllTimeContent(block, mapUrl, singleScope);
    }
    if (notice) {
      block.prepend(notice);
    }
  }

  function fetchJson(url, sameOrigin) {
    return fetch(url, { credentials: sameOrigin ? "same-origin" : "omit" })
      .then(function (response) {
        if (!response.ok) {
          throw new Error("User statistics request failed: " + response.status);
        }
        return response.json();
      });
  }

  var blocks = document.querySelectorAll("[data-user-metrics-url]:not([data-webapp-metrics-url])");
  if (!blocks.length) {
    return;
  }

  var primaryUrl = blocks[0].dataset.userMetricsUrl;
  var fallbackUrl = blocks[0].dataset.userMetricsFallbackUrl || "";

  fetchJson(primaryUrl, true)
    .then(function (data) {
      if (data && !data.unavailable && Array.isArray(data.months) && data.months.length) {
        blocks.forEach(function (block, blockIndex) {
          render(block, data, false, blockIndex);
        });
        return;
      }
      if (!fallbackUrl) {
        blocks.forEach(function (block, blockIndex) {
          render(block, data || { unavailable: true }, false, blockIndex);
        });
        return;
      }
      return fetchJson(fallbackUrl, false).then(function (fallbackData) {
        blocks.forEach(function (block, blockIndex) {
          render(block, fallbackData, true, blockIndex);
        });
      });
    })
    .catch(function () {
      if (!fallbackUrl) {
        blocks.forEach(function (block) {
          renderStatus(block, "User statistics could not be loaded.");
        });
        return;
      }
      fetchJson(fallbackUrl, false)
        .then(function (fallbackData) {
          blocks.forEach(function (block, blockIndex) {
            render(block, fallbackData, true, blockIndex);
          });
        })
        .catch(function () {
          blocks.forEach(function (block) {
            renderStatus(block, "User statistics could not be loaded.");
          });
        });
    });
}());
