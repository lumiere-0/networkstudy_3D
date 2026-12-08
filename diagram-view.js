'use strict';
// 회사 네트워크 구성도 화면임. 데이터와 계산은 diagrams.js(DiagramEngine)가 맡고 여기서는 SVG 그리기와 조작만 함.
// 상태를 바꾼 뒤 commit() 한 번이면 체크리스트 판정, 구성도, 카드, 탭이 모두 다시 그려짐.
function createDiagramView({ onOpenLab, onOpenFreeLab }) {
  const engine = DiagramEngine;
  const byId = id => document.getElementById(id);
  const elements = {
    page: byId('diagram-page'),
    svg: byId('diagram-svg'),
    card: byId('diagram-card'),
    stepCard: byId('diagram-step'),
    toast: byId('diagram-toast'),
    companySelect: byId('company-select'),
    resetButton: byId('reset-diagram'),
    tabButtons: [...document.querySelectorAll('[data-diagram-tab]')],
    tabBodies: { overview: byId('diagram-overview'), flows: byId('diagram-flows'), checklist: byId('diagram-checklist') },
  };
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const labsById = new Map(LAB_DEFINITIONS.map(lab => [lab.id, lab]));
  const TYPE_LABELS = {
    pc: '데스크톱 PC', laptop: '노트북', phone: '휴대폰', printer: '네트워크 프린터', switch: '스위치', l3switch: 'L3 스위치',
    ap: '무선 AP', router: '라우터', firewall: '방화벽', vpn: 'VPN 장비', cloud: '인터넷', server: '서버', db: '데이터베이스 서버',
    lb: '로드 밸런서', gateway: '게이트웨이',
  };
  const LINK_KIND_LABELS = { wired: '랜선(유선)', wireless: '무선(Wi-Fi)', wan: '인터넷 회선', trunk: '트렁크 (여러 VLAN 을 함께 나름)', tunnel: 'VPN 터널 (인터넷 위 암호화 통로)', private: '사설 연결 (전용 회선)' };
  const LINK_TERMS = { wireless: ['wireless'], trunk: ['trunk', 'vlan'], tunnel: ['vpn'], private: ['privateLine'] };
  const PHASE_LABELS = { request: '요청 →', response: '← 응답', fail: '✕ 멈춤 (장애)', blocked: '✕ 차단 (보안 규칙)' };
  const DEFAULT_EXAMPLE_NOTE = '실제 회사마다 장비 수와 주소는 다릅니다. 이 구성은 이런 유형의 회사에서 쓸 수 있는 예시입니다.';

  const view = {
    scenario: null,
    session: null,
    tab: 'overview',
    selected: null,
    flowId: null,
    trace: null,
    stepIndex: 0,
    traceRecorded: false,
    pickSelections: {},
    viewBox: null,
    toastTimer: null,
  };

  /* ---------- 상태 변경 ---------- */

  function loadScenario(scenarioId) {
    view.scenario = DIAGRAM_SCENARIOS.find(scenario => scenario.id === scenarioId) ?? DIAGRAM_SCENARIOS[0];
    view.session = view.scenario.ready ? engine.createSession(view.scenario) : null;
    view.selected = null;
    view.flowId = null;
    view.trace = null;
    view.pickSelections = {};
    fitView();
    commit();
  }

  // 선이나 장비 상태가 바뀌면 보던 경로를 새 상태로 다시 계산하고 처음 단계로 돌아감
  function startTrace(flowId) {
    view.flowId = flowId;
    view.trace = flowId ? engine.traceFlow(view.scenario, flowId, view.session.state) : null;
    view.stepIndex = 0;
    view.traceRecorded = false;
  }

  function goToStep(index) {
    if (!view.trace) return;
    view.stepIndex = Math.max(0, Math.min(index, view.trace.steps.length - 1));
    if (view.stepIndex === view.trace.steps.length - 1 && !view.traceRecorded) {
      view.traceRecorded = true;
      engine.recordTraceFinished(view.session, view.trace);
    }
    commit();
  }

  function commit() {
    if (view.session) {
      const finished = engine.advanceChecklist(view.scenario, view.session);
      if (finished.length) {
        const allDone = view.session.itemIndex === view.scenario.checklist.length;
        showToast(allDone ? `${view.scenario.title} 체크리스트를 모두 마쳤습니다!` : `체크리스트 ${view.session.itemIndex}번까지 완료했습니다.`, 'ok');
      }
    }
    renderCompanySelect();
    renderSvg();
    renderCard();
    renderStepCard();
    renderOverview();
    renderFlows();
    renderChecklist();
  }

  function showToast(message, tone = '') {
    clearTimeout(view.toastTimer);
    elements.toast.textContent = message;
    elements.toast.className = `toast show ${tone}`;
    view.toastTimer = setTimeout(() => { elements.toast.className = 'toast'; }, 2600);
  }

  /* ---------- 확대, 축소, 이동 ---------- */

  function fitView() {
    view.viewBox = [...(view.scenario.viewBox ?? [0, 0, 1200, 720])];
    applyViewBox();
  }

  function applyViewBox() {
    elements.svg.setAttribute('viewBox', view.viewBox.join(' '));
  }

  function zoomBy(factor, center) {
    const [x, y, width, height] = view.viewBox;
    const baseWidth = (view.scenario.viewBox ?? [0, 0, 1200])[2];
    const nextWidth = Math.min(baseWidth * 2, Math.max(baseWidth * 0.3, width * factor));
    const scale = nextWidth / width;
    const focus = center ?? { x: x + width / 2, y: y + height / 2 };
    view.viewBox = [focus.x - (focus.x - x) * scale, focus.y - (focus.y - y) * scale, nextWidth, height * scale];
    applyViewBox();
  }

  function panBy(svgDx, svgDy) {
    view.viewBox[0] += svgDx;
    view.viewBox[1] += svgDy;
    applyViewBox();
  }

  function clientToSvg(clientX, clientY) {
    const point = elements.svg.createSVGPoint();
    point.x = clientX;
    point.y = clientY;
    return point.matrixTransform(elements.svg.getScreenCTM().inverse());
  }

  /* ---------- SVG 그리기 ---------- */

  const ICONS = {
    pc: '<rect x="-24" y="-24" width="48" height="32" rx="3" class="icon-body"/><rect x="-20" y="-20" width="40" height="24" class="icon-screen"/><path d="M-6 8h12v7h-12z M-16 17h32" class="icon-line"/>',
    laptop: '<rect x="-20" y="-22" width="40" height="27" rx="3" class="icon-body"/><rect x="-16" y="-18" width="32" height="19" class="icon-screen"/><path d="M-28 7h56l-5 9h-46z" class="icon-body"/>',
    printer: '<rect x="-14" y="-26" width="28" height="14" class="icon-paper"/><rect x="-27" y="-13" width="54" height="25" rx="4" class="icon-body"/><rect x="-14" y="5" width="28" height="15" class="icon-paper"/><circle cx="18" cy="-5" r="2.5" class="icon-dot"/>',
    switch: '<rect x="-36" y="-12" width="72" height="24" rx="3" class="icon-body"/>' + [-26, -16, -6, 4, 14, 24].map(x => `<rect x="${x}" y="-4" width="6" height="6" class="icon-port"/>`).join(''),
    ap: '<path d="M-11 -7a16 16 0 0 1 22 0 M-19 -15a27 27 0 0 1 38 0" class="icon-wave"/><ellipse cx="0" cy="10" rx="26" ry="9" class="icon-body"/><circle cx="0" cy="9" r="3" class="icon-dot"/>',
    router: '<path d="M-18 -2v-20 M18 -2v-20" class="icon-line"/><rect x="-32" y="-4" width="64" height="22" rx="5" class="icon-body"/>' + [-20, -10, 0].map(x => `<circle cx="${x}" cy="7" r="2.5" class="icon-dot"/>`).join(''),
    cloud: '<path d="M-30 18h58a15 15 0 0 0 0-30a21 21 0 0 0-40-6a15 15 0 0 0-18 36z" class="icon-body"/>',
    server: '<rect x="-17" y="-27" width="34" height="54" rx="3" class="icon-body"/><path d="M-11 -15h22 M-11 -5h22 M-11 5h22" class="icon-line"/><circle cx="8" cy="17" r="2.5" class="icon-dot"/>',
    phone: '<rect x="-14" y="-27" width="28" height="52" rx="6" class="icon-body"/><rect x="-10" y="-20" width="20" height="34" class="icon-screen"/><circle cx="0" cy="19" r="2.5" class="icon-dot"/>',
    l3switch: '<rect x="-36" y="-8" width="72" height="24" rx="3" class="icon-body"/>' + [-26, -16, -6, 4, 14, 24].map(x => `<rect x="${x}" y="0" width="6" height="6" class="icon-port"/>`).join('') + '<path d="M-20 -18h40 M12 -24l8 6l-8 6 M-12 -24l-8 6l8 6" class="icon-line"/>',
    firewall: '<rect x="-30" y="-24" width="60" height="46" rx="3" class="icon-fire"/><path d="M-30 -9h60 M-30 6h60 M-12 -24v15 M12 -24v15 M0 -9v15 M-18 6v16 M18 6v16" class="icon-brick"/>',
    vpn: '<path d="M-18 -2v-18" class="icon-line"/><rect x="-32" y="-4" width="64" height="22" rx="5" class="icon-body"/><circle cx="-20" cy="7" r="2.5" class="icon-dot"/><circle cx="-10" cy="7" r="2.5" class="icon-dot"/><path d="M8 -20v-6a8 8 0 0 1 16 0v6" class="icon-line"/><rect x="3" y="-21" width="26" height="19" rx="3" class="icon-lock"/>',
    db: '<path d="M-22 -18v36a22 8 0 0 0 44 0v-36" class="icon-body"/><ellipse cx="0" cy="-18" rx="22" ry="8" class="icon-body"/><path d="M-22 0a22 8 0 0 0 44 0" class="icon-line"/>',
    lb: '<rect x="-30" y="-18" width="60" height="36" rx="7" class="icon-body"/><path d="M-20 0h12 M-8 0l18 -10 M-8 0h18 M-8 0l18 10" class="icon-line"/><circle cx="14" cy="-10" r="3" class="icon-dot"/><circle cx="14" cy="0" r="3" class="icon-dot"/><circle cx="14" cy="10" r="3" class="icon-dot"/>',
    gateway: '<path d="M-28 22v-24a28 24 0 0 1 56 0v24z" class="icon-body"/><path d="M-11 22v-14a11 11 0 0 1 22 0v14" class="icon-line"/>',
  };

  // 요청 화살표와 응답 화살표가 같은 선 위에서 겹치지 않도록 선의 양쪽으로 조금씩 비켜 그림
  function linkGeometry(link, from, to) {
    const deviceA = engine.deviceOf(view.scenario, link.a);
    const deviceB = engine.deviceOf(view.scenario, link.b);
    const length = Math.hypot(deviceB.x - deviceA.x, deviceB.y - deviceA.y);
    const normal = { x: -(deviceB.y - deviceA.y) / length, y: (deviceB.x - deviceA.x) / length };
    const start = engine.deviceOf(view.scenario, from);
    const end = engine.deviceOf(view.scenario, to);
    const direction = { x: (end.x - start.x) / length, y: (end.y - start.y) / length };
    return { start, end, normal, direction, length, mid: { x: (deviceA.x + deviceB.x) / 2, y: (deviceA.y + deviceB.y) / 2 } };
  }

  function flowArrow(step) {
    const { start, end, normal, direction } = linkGeometry(engine.linkOf(view.scenario, step.link.id), step.link.from, step.link.to);
    const side = step.phase === 'response' ? -8 : 8;
    const trim = 64;
    const from = { x: start.x + direction.x * trim + normal.x * side, y: start.y + direction.y * trim + normal.y * side };
    const to = { x: end.x - direction.x * trim + normal.x * side, y: end.y - direction.y * trim + normal.y * side };
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const phaseClass = step.phase === 'response' ? 'response' : 'request';
    return `<polyline class="flow-arrow ${phaseClass}" points="${from.x},${from.y} ${middle.x},${middle.y} ${to.x},${to.y}" marker-mid="url(#arrow-${phaseClass})" marker-end="url(#arrow-${phaseClass})"/>`;
  }

  function renderSvg() {
    const scenario = view.scenario;
    if (!scenario.ready) {
      elements.svg.innerHTML = `<text x="600" y="340" class="placeholder" text-anchor="middle">${escapeHtml(scenario.title)} 구성도는 다음 작업에서 추가합니다.</text>
        <text x="600" y="380" class="placeholder small" text-anchor="middle">지금은 "소규모 사무실"을 골라 학습할 수 있습니다.</text>`;
      return;
    }
    const focusKey = document.activeElement?.closest?.('#diagram-svg [data-key]')?.dataset.key;
    const state = view.session.state;
    const shownSteps = view.trace ? view.trace.steps.slice(0, view.stepIndex + 1) : [];
    const currentStep = shownSteps.at(-1);
    const visitedIds = new Set(shownSteps.map(step => step.deviceId));
    const parts = [`<defs>
      <marker id="arrow-request" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" class="arrow-request"/></marker>
      <marker id="arrow-response" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" class="arrow-response"/></marker>
    </defs>`];
    for (const zone of scenario.zones) {
      parts.push(`<rect class="zone ${zone.tone}" x="${zone.x}" y="${zone.y}" width="${zone.width}" height="${zone.height}" rx="18"/>
        <text class="zone-label" x="${zone.x + 20}" y="${zone.y + 34}">${escapeHtml(zone.label)}</text>`);
    }
    for (const link of scenario.links) {
      const { mid, normal } = linkGeometry(link, link.a, link.b);
      const deviceA = engine.deviceOf(scenario, link.a);
      const deviceB = engine.deviceOf(scenario, link.b);
      const isDown = state.downLinks.has(link.id);
      const isSelected = view.selected?.kind === 'link' && view.selected.id === link.id;
      // 라벨은 선 위쪽(세로선이면 오른쪽)에 붙이고, 세로에 가까운 선은 글자가 선을 덮지 않게 한쪽 정렬함
      const labelOffset = normal.y > 0 || (normal.y === 0 && normal.x < 0) ? -1 : 1;
      const labelX = mid.x + normal.x * 16 * labelOffset;
      const labelAnchor = Math.abs(normal.x) > 0.7 ? (normal.x * labelOffset > 0 ? 'start' : 'end') : 'middle';
      const labelText = isDown ? `${link.label || '연결'} 끊김` : link.label;
      const ariaLabel = escapeHtml(`${deviceA.name}, ${deviceB.name} 사이 ${link.label || LINK_KIND_LABELS[link.kind]}${isDown ? ', 끊김' : ''}`);
      if (link.kind === 'tunnel') {
        // 터널은 인터넷 구간 위로 휘어진 굵은 띠로 그리고, 경로가 터널을 쓰는 동안 밝게 표시함
        const control = { x: mid.x, y: mid.y + (link.bend ?? -150) };
        const apex = { x: mid.x, y: mid.y + (link.bend ?? -150) / 2 };
        const inUse = shownSteps.some(step => step.tunnelId === link.id && step.phase !== 'fail');
        const curve = `M${deviceA.x} ${deviceA.y} Q${control.x} ${control.y} ${deviceB.x} ${deviceB.y}`;
        parts.push(`<g class="link tunnel${isDown ? ' down' : ''}${inUse ? ' in-use' : ''}${isSelected ? ' selected' : ''}" data-link="${link.id}" data-key="link:${link.id}" tabindex="0" role="button" aria-label="${ariaLabel}">
          <path class="link-hit" d="${curve}"/><path class="link-line" d="${curve}"/>
          <text class="link-label" x="${apex.x}" y="${apex.y - 14}" text-anchor="middle">${escapeHtml(labelText)}</text>
        </g>`);
        continue;
      }
      parts.push(`<g class="link ${link.kind}${isDown ? ' down' : ''}${isSelected ? ' selected' : ''}" data-link="${link.id}" data-key="link:${link.id}" tabindex="0" role="button" aria-label="${ariaLabel}">
        <line class="link-hit" x1="${deviceA.x}" y1="${deviceA.y}" x2="${deviceB.x}" y2="${deviceB.y}"/>
        <line class="link-line" x1="${deviceA.x}" y1="${deviceA.y}" x2="${deviceB.x}" y2="${deviceB.y}"/>
        <text class="link-label" x="${labelX}" y="${mid.y + normal.y * 16 * labelOffset + 5}" text-anchor="${labelAnchor}">${escapeHtml(labelText)}</text>
      </g>`);
    }
    for (const step of shownSteps) {
      // 장애로 멈춘 단계는 선을 건너지 못했으므로 화살표를 그리지 않음. 차단이나 터널 장애는 장비까지는 도착한 것임
      if (step.link && (step.phase !== 'fail' || step.arrived)) parts.push(flowArrow(step));
    }
    for (const device of scenario.devices) {
      const classes = ['node', device.type];
      if (state.offDevices.has(device.id)) classes.push('off');
      if (visitedIds.has(device.id)) classes.push('visited');
      if (currentStep?.deviceId === device.id) classes.push(currentStep.phase === 'fail' || currentStep.phase === 'blocked' ? 'failed' : `current ${currentStep.phase}`);
      if (view.selected?.kind === 'device' && view.selected.id === device.id) classes.push('selected');
      const addressLines = device.address ? device.address.split(' / ') : [];
      parts.push(`<g class="${classes.join(' ')}" data-device="${device.id}" data-key="device:${device.id}" transform="translate(${device.x} ${device.y})" tabindex="0" role="button" aria-label="${escapeHtml(`${device.name}, ${TYPE_LABELS[device.type]}${state.offDevices.has(device.id) ? ', 꺼짐' : ''}`)}">
        <rect class="node-box" x="-62" y="-42" width="124" height="80" rx="14"/>
        <g class="icon">${ICONS[device.type]}</g>
        ${state.offDevices.has(device.id) ? '<text class="off-badge" x="0" y="-48" text-anchor="middle">꺼짐</text>' : ''}
        <text class="node-name" x="0" y="62" text-anchor="middle">${escapeHtml(device.name)}</text>
        ${addressLines.map((line, index) => `<text class="node-address" x="0" y="${82 + index * 18}" text-anchor="middle">${escapeHtml(line)}</text>`).join('')}
      </g>`);
    }
    // 멈춘 곳 표시는 장비 상자에 가리지 않게 맨 위에 그리고, 장비에서 멈췄으면 상자 오른쪽 위 모서리에 붙임
    if (currentStep?.phase === 'fail' || currentStep?.phase === 'blocked') {
      const brokenLink = currentStep.link && state.downLinks.has(currentStep.link.id);
      const stopDevice = engine.deviceOf(scenario, currentStep.deviceId);
      const stopPoint = brokenLink
        ? linkGeometry(engine.linkOf(scenario, currentStep.link.id), currentStep.link.from, currentStep.link.to).mid
        : { x: stopDevice.x + 58, y: stopDevice.y - 40 };
      parts.push(`<g class="stop-mark" transform="translate(${stopPoint.x} ${stopPoint.y})"><circle r="17"/><path d="M-7 -7L7 7M7 -7L-7 7"/></g>`);
    }
    elements.svg.innerHTML = parts.join('');
    if (focusKey) elements.svg.querySelector(`[data-key="${focusKey}"]`)?.focus();
  }

  /* ---------- 장비와 선 설명 카드 ---------- */

  function flowNames(flows) {
    return flows.length ? flows.map(flow => `<b>${escapeHtml(flow.title)}</b>`).join(', ') : '없음';
  }

  function termDetails(termIds) {
    if (!termIds.length) return '';
    return `<details class="terms"><summary>용어 풀이</summary><dl>${termIds.map(termId => {
      const term = DIAGRAM_GLOSSARY[termId];
      return `<dt>${escapeHtml(term.term)}</dt><dd>${escapeHtml(term.text)}<br><small>${escapeHtml(term.example)}</small></dd>`;
    }).join('')}</dl></details>`;
  }

  function renderCard() {
    const selected = view.selected;
    if (!selected || !view.session) {
      elements.card.hidden = true;
      return;
    }
    const scenario = view.scenario;
    const state = view.session.state;
    let html = '';
    if (selected.kind === 'device') {
      const device = engine.deviceOf(scenario, selected.id);
      const isOff = state.offDevices.has(device.id);
      const neighbors = engine.neighborsOf(scenario, device.id);
      const failing = engine.affectedFlows(scenario, engine.createState(), { deviceId: device.id });
      const policies = (scenario.policies ?? []).filter(policy => policy.at === device.id);
      html = `<div class="card-head"><h3>${escapeHtml(device.name)}</h3><button type="button" class="small close" data-diagram-action="close-card" aria-label="설명 닫기">닫기</button></div>
        <p class="muted">${escapeHtml(TYPE_LABELS[device.type])}${device.address ? `, ${escapeHtml(device.address)}` : ''}${isOff ? ', <b class="bad-text">지금 꺼져 있음</b>' : ''}</p>
        <h4>무슨 역할을 하나요</h4><p>${escapeHtml(device.role)}</p>
        <h4>무엇과 연결되나요</h4><ul class="plain-list">${neighbors.map(({ link, device: neighbor }) =>
          `<li><button type="button" class="link-button" data-diagram-action="select-device" data-id="${neighbor.id}">${escapeHtml(neighbor.name)}</button> (${escapeHtml(link.label)}${state.downLinks.has(link.id) ? ', <b class="bad-text">끊김</b>' : ''})</li>`).join('')}</ul>
        <h4>문제가 생기면 누가 영향을 받나요</h4><p>${escapeHtml(device.impact)}</p>
        <p class="muted">이 장비가 꺼지면 실패하는 통신 예제: ${flowNames(failing)}</p>
        ${policies.length ? `<h4>이 장비의 보안 규칙</h4><ul class="plain-list">${policies.map(policy => {
          const isRuleOff = state.disabledRules.has(policy.id);
          return `<li><b>${escapeHtml(policy.name)}</b>: ${escapeHtml(policy.summary)}, ${isRuleOff ? '<b class="bad-text">꺼짐</b>' : '켜짐'}<br>
            ${policy.fixed ? '<small class="muted">구조상 또는 운영 정책상 끌 수 없는 규칙입니다.</small>'
              : `<button type="button" class="small ${isRuleOff ? 'primary' : ''}" data-diagram-action="toggle-rule" data-id="${policy.id}">${isRuleOff ? '규칙 다시 켜기' : '규칙 끄기 (보안 실험)'}</button>`}</li>`;
        }).join('')}</ul>` : ''}
        ${termDetails(device.terms)}
        <div class="button-row">
          <button type="button" class="small" data-diagram-action="toggle-device" data-id="${device.id}">${isOff ? '다시 켜기' : '장비 끄기 (장애 만들기)'}</button>
          ${device.labs.filter(labId => labsById.has(labId)).map(labId => {
            const lab = labsById.get(labId);
            return `<button type="button" class="small primary" data-diagram-action="open-lab" data-id="${labId}">3D 실습 ${lab.number}. ${escapeHtml(lab.title)}</button>`;
          }).join('')}
        </div>`;
    } else {
      const link = scenario.links.find(candidate => candidate.id === selected.id);
      const deviceA = engine.deviceOf(scenario, link.a);
      const deviceB = engine.deviceOf(scenario, link.b);
      const isDown = state.downLinks.has(link.id);
      const failing = engine.affectedFlows(scenario, engine.createState(), { linkId: link.id });
      html = `<div class="card-head"><h3>${escapeHtml(deviceA.name)} ↔ ${escapeHtml(deviceB.name)}</h3><button type="button" class="small close" data-diagram-action="close-card" aria-label="설명 닫기">닫기</button></div>
        <p class="muted">${escapeHtml(LINK_KIND_LABELS[link.kind])}${link.label ? `, ${escapeHtml(link.label)}` : ''}, 상태: ${isDown ? '<b class="bad-text">끊김</b>' : '연결됨'}</p>
        <h4>이 연결이 끊기면 실패하는 통신 예제</h4><p>${flowNames(failing)}</p>
        ${termDetails(LINK_TERMS[link.kind] ?? [])}
        <div class="button-row"><button type="button" class="small ${isDown ? 'primary' : ''}" data-diagram-action="toggle-link" data-id="${link.id}">${isDown ? '다시 연결하기' : '이 연결 끊기 (장애 만들기)'}</button></div>`;
    }
    elements.card.innerHTML = html;
    elements.card.hidden = false;
  }

  /* ---------- 경로 단계 카드 (구성도 위) ---------- */

  function renderStepCard() {
    const trace = view.trace;
    if (!trace) {
      elements.stepCard.hidden = true;
      return;
    }
    const step = trace.steps[view.stepIndex];
    const isLast = view.stepIndex === trace.steps.length - 1;
    const resultText = trace.ok
      ? '결과: 성공입니다. 요청이 목적지에 닿았고 응답도 출발지로 돌아왔습니다.'
      : trace.stop.policyId
        ? '결과: 보안 규칙에 막혔습니다. 장애가 아니라 일부러 막아 둔 통신입니다.'
        : '결과: 실패입니다. 요청이 목적지에 닿지 못해 응답도 오지 않습니다.';
    elements.stepCard.innerHTML = `<p class="card-label">${escapeHtml(trace.flow.title)} <span class="muted">${view.stepIndex + 1} / ${trace.steps.length} 단계</span></p>
      <p class="phase ${step.phase}">${PHASE_LABELS[step.phase]}</p>
      <h3>${escapeHtml(step.title)}</h3>
      ${step.tag ? `<p class="tag-chip ${step.phase}">${escapeHtml(step.tag)}</p>` : ''}
      <p>${escapeHtml(step.text)}</p>
      ${step.cause ? `<p class="hint-text"><b>${step.phase === 'blocked' ? '왜 막아 두었나요' : '원인과 확인할 것'}</b>${escapeHtml(step.cause)}</p>` : ''}
      ${isLast ? `<p class="result ${trace.ok ? 'ok' : 'bad'}">${resultText}</p>` : ''}
      <div class="button-row">
        <button type="button" class="small" data-diagram-action="step-prev" ${view.stepIndex === 0 ? 'disabled' : ''}>◀ 이전</button>
        <button type="button" class="small primary" data-diagram-action="step-next" ${isLast ? 'disabled' : ''}>다음 ▶</button>
        <button type="button" class="small" data-diagram-action="step-restart">처음부터</button>
        <button type="button" class="small" data-diagram-action="close-trace">경로 닫기</button>
      </div>`;
    elements.stepCard.hidden = false;
  }

  /* ---------- 오른쪽 탭 ---------- */

  function renderCompanySelect() {
    elements.companySelect.innerHTML = DIAGRAM_SCENARIOS.map((scenario, index) =>
      `<option value="${scenario.id}" ${scenario.id === view.scenario.id ? 'selected' : ''}>${index + 1}. ${escapeHtml(scenario.title)}${scenario.ready ? '' : ' (준비 중)'}</option>`).join('');
  }

  function stateSummary() {
    const state = view.session.state;
    const changes = [
      ...[...state.downLinks].map(linkId => {
        const link = view.scenario.links.find(candidate => candidate.id === linkId);
        return `${engine.deviceOf(view.scenario, link.a).name} ↔ ${engine.deviceOf(view.scenario, link.b).name} 끊김`;
      }),
      ...[...state.offDevices].map(deviceId => `${engine.deviceOf(view.scenario, deviceId).name} 꺼짐`),
      ...[...state.disabledRules].map(ruleId => `보안 규칙 ${view.scenario.policies.find(policy => policy.id === ruleId).name} 꺼짐`),
    ];
    return changes.length
      ? `<p class="state-line bad">지금 만든 장애: ${changes.map(escapeHtml).join(', ')} <button type="button" class="small" data-diagram-action="restore-all">모두 정상으로</button></p>`
      : '<p class="state-line">모든 장비와 연결이 정상입니다. 장비나 선을 클릭해 장애를 만들 수 있습니다.</p>';
  }

  function renderOverview() {
    const scenario = view.scenario;
    const body = elements.tabBodies.overview;
    if (!scenario.ready) {
      body.innerHTML = `<h2>${escapeHtml(scenario.title)}</h2><p class="goal">${escapeHtml(scenario.summary)}</p>
        <p class="summary">이 회사 유형은 다음 작업에서 구성도, 통신 예제, 체크리스트를 추가합니다. 지금은 위 "회사 유형"에서 1. 소규모 사무실을 고르세요.</p>${freeLabEntryHtml(scenario)}`;
      return;
    }
    const usedTerms = [...new Set([...scenario.devices.flatMap(device => device.terms), ...scenario.links.flatMap(link => LINK_TERMS[link.kind] ?? [])])];
    const policies = scenario.policies ?? [];
    body.innerHTML = `<h2>${escapeHtml(scenario.title)}</h2>
      <p class="goal">${escapeHtml(scenario.summary)}</p>
      <p class="muted-note">${escapeHtml(scenario.exampleNote ?? DEFAULT_EXAMPLE_NOTE)}</p>
      <h3>이 구성도에서 볼 것</h3><p>${escapeHtml(scenario.focus)}</p>
      <h3>구역</h3><ul class="plain-list">${scenario.zones.map(zone => `<li>${escapeHtml(zone.label)}</li>`).join('')}</ul>
      ${policies.length ? `<h3>보안 규칙</h3><ul class="plain-list">${policies.map(policy =>
        `<li><b>${escapeHtml(policy.name)}</b> (${escapeHtml(engine.deviceOf(scenario, policy.at).name)}): ${escapeHtml(policy.summary)}</li>`).join('')}</ul>` : ''}
      <h3>장비 (눌러서 설명 보기)</h3>
      <div class="button-row">${scenario.devices.map(device => `<button type="button" class="small" data-diagram-action="select-device" data-id="${device.id}">${escapeHtml(device.name)}</button>`).join('')}</div>
      <h3>조작 방법</h3>
      <ul class="plain-list">
        <li>장비나 연결선을 클릭하면 설명이 나오고, 끄거나 끊어서 장애를 만들 수 있습니다.</li>
        <li>오른쪽 위 +, − 버튼이나 마우스 휠로 확대하고, 빈 곳을 끌어서 옮깁니다.</li>
        <li>키보드: 방향키로 이동, + 와 − 로 확대 축소, 0 으로 맞춤.</li>
      </ul>
      ${termDetails(usedTerms)}
      <div class="panel-actions"><button type="button" class="primary" data-diagram-action="show-tab" data-id="checklist">체크리스트 시작</button></div>
      ${freeLabEntryHtml(scenario)}`;
  }

  // 자유 실습실 들어가기. 3D 로 옮길 수 있는 구성은 지금은 소규모 사무실뿐임
  function freeLabEntryHtml(scenario) {
    if (!onOpenFreeLab) return '';
    const canClone = scenario.id === 'small-office';
    return `<div class="free-entry"><h3>자유 실습실</h3>
      <p>이 구성도를 직접 바꿔 보며 실험합니다. 장비를 놓고 포트를 골라 연결하고, 주소를 바꾼 뒤 ping 과 웹 접속을 테스트합니다. 3D 책상, 2D 구성도, 가상 터미널이 같은 장비를 씁니다.</p>
      <div class="button-row">${canClone ? '<button type="button" class="small primary" data-diagram-action="free-lab" data-id="office">이 사무실 복제해서 시작</button>' : ''}
        <button type="button" class="small" data-diagram-action="free-lab" data-id="empty">빈 구성도에서 시작</button>
        ${canClone ? '<button type="button" class="small" data-diagram-action="open-lab" data-id="linux-files">리눅스 터미널 실습실</button>' : ''}</div>
      ${canClone ? '<p class="muted-note">복제본에는 PC 2대, 프린터, 스위치, 공유기, 통신사 라우터, 외부 웹 서버가 들어갑니다. 무선 AP 와 노트북은 아직 자유 실습실에서 만들 수 없어 뺍니다.</p>' : '<p class="muted-note">이 회사 유형은 아직 복제할 수 없습니다. 복제는 1. 소규모 사무실에서 됩니다.</p>'}</div>`;
  }

  function renderFlows() {
    const scenario = view.scenario;
    const body = elements.tabBodies.flows;
    if (!scenario.ready) {
      body.innerHTML = '<p class="goal">이 회사 유형의 통신 예제는 준비 중입니다.</p>';
      return;
    }
    const shownSteps = view.trace ? view.trace.steps.slice(0, view.stepIndex + 1) : [];
    body.innerHTML = `<h2>통신 경로 보기</h2>
      <p class="goal">예제를 고르면 출발지부터 목적지까지 지나는 장비와 연결선을 한 단계씩 강조합니다. <span class="legend request">청록 화살표</span>는 요청, <span class="legend response">주황 화살표</span>는 응답입니다.</p>
      ${stateSummary()}
      <div class="flow-list">${scenario.flows.map(flow => `<button type="button" class="flow-button" data-diagram-action="open-flow" data-id="${flow.id}" aria-pressed="${flow.id === view.flowId}">
        <b>${escapeHtml(flow.title)}</b><small>${escapeHtml(flow.summary)}</small></button>`).join('')}</div>
      ${view.trace ? `<h3>${escapeHtml(view.trace.flow.title)}: 지금까지 지난 단계</h3>
        ${view.trace.flow.compareNote ? `<p class="muted-note">${escapeHtml(view.trace.flow.compareNote)}</p>` : ''}
        <ol class="trace-list">${shownSteps.map((step, index) => `<li class="${step.phase}${index === view.stepIndex ? ' current' : ''}">
          <button type="button" class="link-button" data-diagram-action="step-jump" data-id="${index}"><span class="phase ${step.phase}">${PHASE_LABELS[step.phase]}</span> ${escapeHtml(step.title)}</button></li>`).join('')}</ol>
        <p class="muted-note">구성도 위 카드의 "다음"을 눌러 계속 따라가세요.</p>` : ''}`;
  }

  function renderPickItem(item) {
    const answer = view.session.pickAnswers[item.id];
    const selection = view.pickSelections[item.id] ?? new Set();
    const feedback = answer && !answer.correct && !answer.revealed
      ? `<p class="hint-text"><b>아직 아닙니다 (${answer.tries}번 시도)</b>${escapeHtml(item.hint)}</p>` : '';
    return `<p class="quiz-question"><b>${item.single ? '하나 고르기' : '모두 고르기'}</b>${escapeHtml(item.question)}</p>
      <div class="quiz-options">${item.choices.map(deviceId => `<button type="button" class="small" data-diagram-action="pick-toggle" data-item="${item.id}" data-id="${deviceId}" aria-pressed="${selection.has(deviceId)}">${escapeHtml(engine.deviceOf(view.scenario, deviceId).name)}</button>`).join('')}</div>
      ${feedback}
      <div class="button-row">
        <button type="button" class="small primary" data-diagram-action="pick-submit" data-item="${item.id}" ${selection.size ? '' : 'disabled'}>확인</button>
        ${answer && !answer.correct ? `<button type="button" class="small" data-diagram-action="pick-reveal" data-item="${item.id}">정답 보기</button>` : ''}
      </div>`;
  }

  function renderChecklist() {
    const scenario = view.scenario;
    const body = elements.tabBodies.checklist;
    if (!scenario.ready) {
      body.innerHTML = '<p class="goal">이 회사 유형의 체크리스트는 준비 중입니다.</p>';
      return;
    }
    const session = view.session;
    const total = scenario.checklist.length;
    const sections = DIAGRAM_STAGES.map((stage, stageIndex) => {
      const items = scenario.checklist.map((item, index) => ({ item, index })).filter(({ item }) => item.stage === stage.id);
      return `<h3>${stageIndex + 1}. ${escapeHtml(stage.title)}</h3><ol class="steps">${items.map(({ item, index }) => {
        const status = index < session.itemIndex ? 'done' : index === session.itemIndex ? 'current' : 'pending';
        const answer = session.pickAnswers[item.id];
        let content = `<p>${escapeHtml(item.type === 'pick' ? item.question : item.text)}</p>`;
        if (status === 'current' && item.type === 'pick') content = renderPickItem(item);
        if (status === 'current' && item.goal?.trace) {
          content += `<div class="button-row"><button type="button" class="small" data-diagram-action="open-flow" data-id="${item.goal.trace}">이 경로 열기</button></div>`;
        }
        if (status === 'done' && item.type === 'pick') {
          const answerNames = item.answer.map(deviceId => engine.deviceOf(scenario, deviceId).name).join(', ') + (item.acceptAny ? ' 중 하나' : '');
          content += `<p class="why"><b>${answer?.revealed ? '정답 확인' : '정답'}: ${escapeHtml(answerNames)}</b><br>${escapeHtml(item.explain)}</p>`;
        }
        return `<li class="${status}"><span class="mark">${status === 'done' ? '✓' : index + 1}</span><div>${content}</div></li>`;
      }).join('')}</ol>`;
    }).join('');
    const finished = session.itemIndex === total;
    body.innerHTML = `<h2>체크리스트 <span class="muted">${session.itemIndex} / ${total}</span></h2>
      <p class="goal">예상을 먼저 하고, 경로로 확인한 뒤, 장애를 만들어 진단합니다. 각 항목은 실제 구성도 상태와 경로 결과로 판정합니다.</p>
      ${sections}
      ${finished ? `<div class="summary"><b>${escapeHtml(scenario.title)} 완료!</b><p>${escapeHtml(scenario.finishText)}</p>
        <button type="button" class="small" data-diagram-action="reset">처음부터 다시</button></div>` : ''}`;
  }

  function showTab(tab) {
    view.tab = tab;
    elements.tabButtons.forEach(button => button.setAttribute('aria-selected', String(button.dataset.diagramTab === tab)));
    Object.entries(elements.tabBodies).forEach(([name, body]) => { body.hidden = name !== tab; });
  }

  /* ---------- 조작 처리 ---------- */

  function selectItem(kind, id) {
    view.selected = { kind, id };
    commit();
  }

  function handleAction(event) {
    const button = event.target.closest('[data-diagram-action]');
    if (!button || !elements.page.contains(button)) return;
    const { diagramAction: action, id, item } = button.dataset;
    const session = view.session;
    if (action === 'close-card') { view.selected = null; commit(); }
    else if (action === 'select-device') selectItem('device', id);
    else if (action === 'toggle-device') { engine.toggleDevice(session, id); if (view.flowId) startTrace(view.flowId); commit(); }
    else if (action === 'toggle-link') { engine.toggleLink(session, id); if (view.flowId) startTrace(view.flowId); commit(); }
    else if (action === 'toggle-rule') { engine.toggleRule(view.scenario, session, id); if (view.flowId) startTrace(view.flowId); commit(); }
    else if (action === 'restore-all') {
      [...session.state.downLinks].forEach(linkId => engine.toggleLink(session, linkId));
      [...session.state.offDevices].forEach(deviceId => engine.toggleDevice(session, deviceId));
      [...session.state.disabledRules].forEach(ruleId => engine.toggleRule(view.scenario, session, ruleId));
      if (view.flowId) startTrace(view.flowId);
      commit();
    }
    else if (action === 'open-lab') onOpenLab(id);
    else if (action === 'free-lab') onOpenFreeLab?.(id);
    else if (action === 'open-flow') { startTrace(id); commit(); }
    else if (action === 'step-next') goToStep(view.stepIndex + 1);
    else if (action === 'step-prev') goToStep(view.stepIndex - 1);
    else if (action === 'step-jump') goToStep(Number(id));
    else if (action === 'step-restart') { startTrace(view.flowId); commit(); }
    else if (action === 'close-trace') { startTrace(null); commit(); }
    else if (action === 'show-tab') showTab(id);
    else if (action === 'reset') loadScenario(view.scenario.id);
    else if (action === 'pick-toggle') {
      const checklistItem = view.scenario.checklist.find(candidate => candidate.id === item);
      const selection = view.pickSelections[item] ?? new Set();
      if (checklistItem.single) {
        const wasSelected = selection.has(id);
        selection.clear();
        if (!wasSelected) selection.add(id);
      } else if (selection.has(id)) selection.delete(id);
      else selection.add(id);
      view.pickSelections[item] = selection;
      commit();
    }
    else if (action === 'pick-submit') {
      const correct = engine.answerPick(view.scenario, session, item, [...(view.pickSelections[item] ?? [])]);
      if (correct) showToast('정답입니다!', 'ok');
      commit();
    }
    else if (action === 'pick-reveal') {
      engine.answerPick(view.scenario, session, item, [], true);
      commit();
    }
  }

  function bindEvents() {
    document.addEventListener('click', handleAction);
    elements.companySelect.addEventListener('change', () => loadScenario(elements.companySelect.value));
    elements.resetButton.addEventListener('click', () => { loadScenario(view.scenario.id); showToast('구성도를 처음 상태로 되돌렸습니다.'); });
    elements.tabButtons.forEach(button => button.addEventListener('click', () => showTab(button.dataset.diagramTab)));
    byId('diagram-zoom-in').addEventListener('click', () => zoomBy(1 / 1.25));
    byId('diagram-zoom-out').addEventListener('click', () => zoomBy(1.25));
    byId('diagram-zoom-fit').addEventListener('click', fitView);

    // 빈 곳이나 장비를 끌면 화면을 옮기고, 거의 움직이지 않고 떼면 클릭으로 봄
    const svg = elements.svg;
    let drag = null;
    let suppressClick = false;
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, scale: svg.getScreenCTM().a, moved: false };
      suppressClick = false;
    });
    svg.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      if (!drag.moved) { drag.moved = true; svg.setPointerCapture(event.pointerId); svg.classList.add('dragging'); }
      panBy(-dx / drag.scale, -dy / drag.scale);
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    const endDrag = () => {
      if (drag?.moved) suppressClick = true;
      drag = null;
      svg.classList.remove('dragging');
    };
    svg.addEventListener('pointerup', endDrag);
    svg.addEventListener('pointercancel', endDrag);
    svg.addEventListener('click', event => {
      if (suppressClick) { suppressClick = false; return; }
      const target = event.target.closest('[data-device], [data-link]');
      if (!target) { if (view.selected) { view.selected = null; commit(); } return; }
      if (target.dataset.device) selectItem('device', target.dataset.device);
      else selectItem('link', target.dataset.link);
    });
    svg.addEventListener('keydown', event => {
      const target = event.target.closest('[data-device], [data-link]');
      if (!target || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      if (target.dataset.device) selectItem('device', target.dataset.device);
      else selectItem('link', target.dataset.link);
    });
    svg.addEventListener('wheel', event => {
      event.preventDefault();
      zoomBy(event.deltaY > 0 ? 1.15 : 1 / 1.15, clientToSvg(event.clientX, event.clientY));
    }, { passive: false });

    window.addEventListener('keydown', event => {
      if (elements.page.hidden || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target.closest?.('input, textarea, select')) return;
      const panStep = view.viewBox ? view.viewBox[2] * 0.08 : 0;
      const keyActions = {
        ArrowUp: () => panBy(0, -panStep), ArrowDown: () => panBy(0, panStep),
        ArrowLeft: () => panBy(-panStep, 0), ArrowRight: () => panBy(panStep, 0),
        '+': () => zoomBy(1 / 1.25), '=': () => zoomBy(1 / 1.25), '-': () => zoomBy(1.25), '0': fitView,
        Escape: () => { if (view.selected) { view.selected = null; commit(); } },
      };
      const keyAction = keyActions[event.key];
      if (!keyAction) return;
      event.preventDefault();
      keyAction();
    });
  }

  try {
    engine.runSelfChecks(DIAGRAM_SCENARIOS);
  } catch (error) {
    console.error(error);
  }
  bindEvents();
  showTab('overview');
  loadScenario(DIAGRAM_SCENARIOS[0].id);

  return { showToast };
}
