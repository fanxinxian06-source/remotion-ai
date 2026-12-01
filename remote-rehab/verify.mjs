import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const pagePath = new URL('./index.html', import.meta.url);
const html = await readFile(pagePath, 'utf8');
const rehabPage = await readFile(new URL('./rehabilitation.html', import.meta.url), 'utf8');
const industryPage = await readFile(new URL('./industry-safety.html', import.meta.url), 'utf8');
const originalSplit = await readFile(new URL('./split.html', import.meta.url), 'utf8');
const route = await readFile(new URL('./route.js', import.meta.url), 'utf8');
const modelNames = await readdir(new URL('./models/', import.meta.url));
const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc=)(?![^>]*\btype="module")[^>]*>([\s\S]*?)<\/script>/gi)];
const moduleScripts = [...html.matchAll(/<script\s+type="module"\s+src="([^"]+)"[^>]*>\s*<\/script>/gi)];
const inlineModules = [...html.matchAll(/<script\s+type="module"(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
assert.equal(inlineScripts.length, 1, 'page should keep one inline app script');
assert.equal(moduleScripts.length, 1, 'page should load one dedicated vision module');
assert.equal(inlineModules.length, 1, 'page should keep one inline skeleton module');
assert.ok(/src="\.\/vision\.mjs"\s+onerror="window\.visionModuleLoadError\(\)"/.test(html), 'vision load errors should come from the module request, not a separate probe');
new vm.Script(inlineScripts[0][1], { filename: fileURLToPath(pagePath) });
new vm.Script(inlineModules[0][1], { filename: fileURLToPath(pagePath) });
const visionPath = new URL(moduleScripts[0][1], pagePath);
const vision = await readFile(visionPath, 'utf8');

const dictMatch = inlineScripts[0][1].match(/const I=(\{[\s\S]*?\n\});/);
assert.ok(dictMatch, 'translation dictionaries should be defined');
const dictionaries = vm.runInNewContext(`(${dictMatch[1]})`);
for (const [, locale, extra] of inlineScripts[0][1].matchAll(/Object\.assign\(I\.(zh|en|ko),(\{.*?\})\);/g)) {
  Object.assign(dictionaries[locale], vm.runInNewContext(`(${extra})`));
}
for (const [, , source] of inlineScripts[0][1].matchAll(/const (Z|Z2|T2|T3)=(\{[\s\S]*?\});/g)) {
  const extra = vm.runInNewContext(`(${source})`);
  for (const locale of ['zh', 'en', 'ko']) Object.assign(dictionaries[locale], extra[locale] || extra.en);
}
for (const [, keys] of inlineScripts[0][1].matchAll(/\[([^\]]+)\]\.forEach\(k=>I\.ko\[k\]=I\.en\[k\]\)/g)) {
  for (const [, key] of keys.matchAll(/'([^']+)'/g)) dictionaries.ko[key] = dictionaries.en[key];
}
assert.deepEqual(Object.keys(dictionaries).sort(), ['en', 'ko', 'zh']);
const referenceKeys = Object.keys(dictionaries.zh).sort();
for (const locale of ['en', 'ko']) {
  assert.deepEqual(Object.keys(dictionaries[locale]).sort(), referenceKeys, `${locale} translation keys must match Chinese`);
}
const referencedKeys = new Set([
  ...[...html.matchAll(/data-i="([^"]+)"/g)].map(m => m[1]),
  ...[...inlineScripts[0][1].matchAll(/tr\('([^']+)'\)/g)].map(m => m[1]),
  ...[...vision.matchAll(/translate\('([^']+)'\)/g)].map(m => m[1]),
]);
for (const key of referencedKeys) assert.ok(dictionaries.zh[key], `missing Chinese string: ${key}`);

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
assert.equal(ids.length, new Set(ids).size, 'HTML IDs must be unique');
const idSet = new Set(ids);
const dynamicIds = new Set([...inlineScripts[0][1].matchAll(/\.id\s*=\s*'([^']+)'/g)].map(m => m[1]));
for (const [, id] of [...inlineScripts[0][1].matchAll(/\$\('#([^']+)'\)/g), ...inlineModules[0][1].matchAll(/\$\('#([^']+)'\)/g), ...vision.matchAll(/\$\('([^']+)'\)/g)]) {
  assert.ok(idSet.has(id) || dynamicIds.has(id), `script references missing element #${id}`);
}
assert.equal((html.match(/<meta name="viewport"/g) || []).length, 1);
assert.ok(!/\b(XMLHttpRequest|WebSocket|EventSource|navigator\.bluetooth|requestDevice\s*\()\b/i.test(`${html}\n${vision}`) && !/\b(localStorage|sessionStorage)\b/i.test(vision), 'camera module does not upload, persist, or access unrelated device APIs');
assert.ok(!/<(?:img|iframe|audio)[^>]+(?:src|srcset)=/i.test(html), 'no external media embeds');
assert.ok(!/fetch\s*\(/i.test(vision), 'app code must not upload video frames');
assert.ok(/navigator\.mediaDevices\.getUserMedia/.test(vision), 'camera is requested by the vision module');
assert.ok(/classList\.toggle\('is-live', Boolean\(stream\)\)/.test(vision) && /#visionStage canvas\{z-index:1;background:transparent;pointer-events:none\}/.test(html), 'the main camera preview is visible as soon as its stream exists, independent of inference');
assert.ok(/cameraPanel\.open = true/.test(vision) && /cameraPanel\.scrollIntoView/.test(vision), 'the rehab camera button opens and reveals the live-preview panel');
assert.ok(/let previewOnly = false/.test(vision) && /stage === 'model' && stream && cameraStream === stream[\s\S]*previewOnly = true[\s\S]*setStatus\('visionPreviewOnly'\)/.test(vision), 'model-load failures preserve the user-opened camera preview and stop control');
assert.ok(dictionaries.zh.visionPreviewOnly && dictionaries.en.visionPreviewOnly && dictionaries.ko.visionPreviewOnly, 'preview-only state is localized');
assert.ok(/NotAllowedError/.test(vision) && /NotFoundError/.test(vision) && /NotReadableError/.test(vision) && /visionSecureError/.test(vision), 'camera denial, missing device, busy device, and insecure context are surfaced');
assert.ok(/id="visionFacing"[\s\S]*value="user"[\s\S]*value="environment"/.test(html), 'front and rear camera choices are available');
assert.ok(/facingMode:\s*\{\s*ideal:\s*facingSelect\.value\s*\}/.test(vision), 'selected camera direction is passed to the browser');
assert.ok(/visionFacingUnsupported/.test(vision) && /visionCameraDenied/.test(vision), 'camera direction and permission failures are surfaced');
assert.ok(/PULSE_MIN_DURATION_MS\s*=\s*10000/.test(vision) && /variance < 0\.0064/.test(vision), 'pulse output requires a warm-up and usable signal quality');
assert.ok(/PULSE_MIN_DURATION_MS\s*=\s*10000/.test(vision) && /cannot assess health|无法判断健康状况|脉搏估算仅用于技术演示|pulse estimates are technical demos/.test(inlineScripts[0][1]), 'camera pulse UI disclaims health assessment');
assert.ok(/startButton\.addEventListener\('click',[\s\S]*?startVision\(\)/.test(vision), 'start button launches camera inference');
assert.ok(/track\.stop\(\)/.test(vision) && /releaseModels\(\)/.test(vision), 'stop releases camera tracks and models');
assert.ok(/PoseLandmarker\.createFromOptions/.test(vision) && /detectForVideo/.test(vision), 'MediaPipe pose runs on video frames');
assert.ok(/FaceDetector\.createFromOptions/.test(vision) && /FACE_NEAR_RATIO/.test(vision), 'face proximity is an anonymous screen-size heuristic');
assert.ok(!/FaceRecognizer|face.?embedding|identity.?match/i.test(vision), 'no face identity recognition');
for (const model of ['yolox_nano.onnx', 'pose_landmarker_lite.task', 'blaze_face_short_range.tflite']) {
  assert.ok(vision.includes(`./models/${model}`), `vision module must load ${model} from the models folder`);
  const info = await stat(new URL(`./models/${model}`, import.meta.url));
  assert.ok(info.size > 100_000, `model file ${model} must be present and non-empty`);
}
for (const token of ['normal', 'heat', 'missing']) assert.ok(inlineScripts[0][1].includes(`'${token}'`), `scenario ${token} is wired`);
for (const token of ['missingNote', 'heatNote', 'normalNote', 'missingAlert', 'missingAlertDesc']) assert.ok(dictionaries.zh[token], `scenario copy ${token} exists`);
assert.ok(/scenario==='missing'[\s\S]*?qualityPoor/.test(inlineScripts[0][1]), 'missing signal maps metrics to unavailable');
assert.ok(/scenario==='missing'[\s\S]*?id:4,level:'info'/.test(inlineScripts[0][1]), 'missing signal creates a review prompt');
assert.ok(/scenario==='heat'[\s\S]*?id:3,level:'high'/.test(inlineScripts[0][1]), 'heat scenario creates a conservative review prompt');
assert.ok(/a\.ack=true/.test(inlineScripts[0][1]) && /alerts=alerts\.filter/.test(inlineScripts[0][1]), 'acknowledge and resolve actions are wired');
assert.ok(/<button[^>]+id="watchConnect"[^>]+aria-haspopup="dialog"/.test(html) && /\$\('#watchConnect'\)\.onclick=showModal/.test(inlineScripts[0][1]), 'device connection indicator opens the simulator');
assert.ok(/@keyframes signalPulse/.test(html) && /@keyframes packet/.test(html), 'online indicators and data-path packets animate');
assert.ok(html.includes('aria-live="polite"') && html.includes('role="dialog"'), 'dynamic updates and scenario dialog expose accessibility roles');
assert.ok(html.includes('@media(max-width:700px)') && html.includes('prefers-reduced-motion:reduce'), 'mobile and reduced-motion styles exist');
new vm.Script(route, { filename: fileURLToPath(new URL('./route.js', import.meta.url)) });
const rehabScripts = [...rehabPage.matchAll(/<script>([\s\S]*?)<\/script>/gi)];
for (const [, source] of rehabScripts) new vm.Script(source);
const rhythmScript = rehabScripts[rehabScripts.length - 1][1];
const rhythmElements = new Map();
for (const [id, value] of [['rhythmWork', '30'], ['rhythmRest', '15'], ['rhythmRounds', '3']]) {
  rhythmElements.set(id, { value, events: {}, addEventListener(type, handler) { this.events[type] = handler; } });
}
for (const id of ['rhythmClock', 'rhythmPhase', 'rhythmRound', 'rhythmProgress', 'rhythmToggle', 'rhythmStatus', 'rhythmReset']) {
  rhythmElements.set(id, { textContent: '', value: 0, max: 0, disabled: false, attributes: {}, events: {}, addEventListener(type, handler) { this.events[type] = handler; }, setAttribute(name, value) { this.attributes[name] = value; } });
}
let fakeNow = 100_000;
let nextTimerId = 0;
const rhythmIntervals = new Map();
class RhythmDate extends Date { static now() { return fakeNow; } }
vm.runInNewContext(rhythmScript, {
  document: { getElementById: id => rhythmElements.get(id) },
  window: {
    setInterval(callback) { const id = ++nextTimerId; rhythmIntervals.set(id, callback); return id; },
    clearInterval(id) { rhythmIntervals.delete(id); },
  },
  clearInterval: id => rhythmIntervals.delete(id),
  Date: RhythmDate,
});
const rhythmWork = rhythmElements.get('rhythmWork');
const rhythmRest = rhythmElements.get('rhythmRest');
const rhythmRounds = rhythmElements.get('rhythmRounds');
const rhythmToggle = rhythmElements.get('rhythmToggle');
rhythmWork.value = '5'; rhythmRest.value = '0'; rhythmRounds.value = '2';
rhythmWork.events.change();
rhythmToggle.events.click();
fakeNow += 5_000;
rhythmIntervals.get(1)();
assert.equal(rhythmElements.get('rhythmRound').textContent, '第 2 / 2 轮', 'zero-second rest should advance directly to the next round');
fakeNow += 5_000;
rhythmIntervals.get(1)();
assert.equal(rhythmElements.get('rhythmPhase').textContent, '本轮完成', 'timer should finish after the configured rounds');
assert.equal(rhythmElements.get('rhythmClock').textContent, '00:00', 'completed timer should display zero');
assert.ok(rehabPage.includes('view=rehab') && rehabPage.includes('allow="camera"'), 'rehab page opens its dedicated view and grants only the camera feature to its frame');
assert.ok(rehabPage.includes('industry-safety.html') && industryPage.includes('rehabilitation.html') && rehabPage.includes('split.html') && industryPage.includes('split.html'), 'the new pages link to each other and preserve an entry to the original split');
for (const capability of ['关节活动度（ROM）', '自动运动计数', '实时姿势提示', '左右对称性', '平衡观察', '步态节律观察', '代偿动作提示', '反应速度', '运动疲劳估算', '跌倒风险筛查', '手功能评估', '康复训练交互', '康复进度']) {
  assert.ok(rehabPage.includes(capability), `rehab capability map includes ${capability}`);
}
const gaitSideSource = inlineModules[0][1].match(/function gaitSide\(leftY,rightY\)\{[^}]+\}/);
assert.ok(gaitSideSource, 'gait demo defines a bounded ankle-event detector');
const gaitSide = vm.runInNewContext(`(${gaitSideSource[0]})`);
assert.equal(gaitSide(0.2, 0.3), 'left', 'higher left ankle landmark should be classified as left');
assert.equal(gaitSide(0.3, 0.2), 'right', 'higher right ankle landmark should be classified as right');
assert.equal(gaitSide(0.24, 0.21), null, 'small ankle differences should not count as gait events');
const gaitTransitionSource = inlineModules[0][1].match(/function gaitTransition\(state,side,now\)[^\n]+/);
assert.ok(gaitTransitionSource, 'gait demo defines an alternating-event debounce');
const gaitTransition = vm.runInNewContext(`(${gaitTransitionSource[0]})`);
const gaitState = { lastSide: null, lastEventAt: 0 };
assert.equal(gaitTransition(gaitState, 'left', 1_000), false, 'initial ankle side establishes a baseline');
assert.equal(gaitTransition(gaitState, 'right', 1_200), true, 'an alternating ankle event is counted');
assert.equal(gaitTransition(gaitState, 'left', 1_300), false, 'rapid repeated changes are debounced');
assert.equal(gaitTransition(gaitState, 'right', 1_800), true, 'alternating events resume after the debounce window');
const repTransitionSource = inlineModules[0][1].match(/function repTransition\(state,value,high,low,now\)[^\n]+/);
assert.ok(repTransitionSource, 'movement counter defines a hysteresis-based repetition transition');
const repTransition = vm.runInNewContext(`(${repTransitionSource[0]})`);
const repState = { count: 0, active: false, lastAt: 0 };
assert.equal(repTransition(repState, 10, 40, 18, 1_000), false, 'repetition counter ignores the resting pose');
assert.equal(repTransition(repState, 50, 40, 18, 1_100), false, 'repetition counter arms after crossing the demo threshold');
assert.equal(repTransition(repState, 10, 40, 18, 1_200), true, 'repetition counter counts a completed movement cycle');
assert.equal(repTransition(repState, 50, 40, 18, 1_300), false, 'repetition counter rearms for the next cycle');
assert.equal(repTransition(repState, 10, 40, 18, 1_400), false, 'rapid repeated movement cycles are debounced');
assert.ok(/id="gaitDemo" hidden/.test(html) && /gaitDemo'\)\.hidden=false/.test(inlineModules[0][1]) && /gaitStatusKey='gaitNeedFeet'/.test(inlineModules[0][1]), 'gait demo is limited to rehab mode and reports low-visibility keypoints');
assert.ok(/id="gaitMovement"/.test(html) && /id="gaitRepCount"/.test(html) && /observeRepetition\(a,n\)/.test(inlineModules[0][1]) && /bilateralKneeDifference/.test(inlineModules[0][1]), 'camera demo adds optional movement counts and bilateral knee-angle comparison');
assert.ok(/id="rhythmTimer"/.test(rehabPage) && /id="rhythmWork"[^>]*type="number"/.test(rehabPage) && /id="rhythmRest"[^>]*type="number"/.test(rehabPage) && /id="rhythmRounds"[^>]*type="number"/.test(rehabPage), 'rehab page includes user-configurable work, rest, and round settings');
assert.ok(/id="rhythmToggle"/.test(rehabPage) && /id="rhythmReset"/.test(rehabPage) && /setInterval\(tick,200\)/.test(rhythmScript) && /clearInterval\(interval\)/.test(rhythmScript), 'rhythm timer supports start, pause, countdown, and reset');
assert.ok(/Number\.isFinite\(parsed\)/.test(rhythmScript) && /remaining===0/.test(rhythmScript) && /role="status" aria-live="polite"/.test(rehabPage), 'timer handles zero-length rest intervals and exposes phase changes accessibly');
assert.ok(/@media\(max-width:700px\)\{\.rhythm-card\{grid-template-columns:1fr/.test(rehabPage), 'rhythm timer collapses to a single column on mobile');
assert.ok(!/getUserMedia|localStorage/.test(rhythmScript) && /不是运动建议或治疗方案/.test(rehabPage), 'rhythm timer needs no camera or saved data and disclaims clinical prescription');
assert.ok(!/工业预警|安全帽|安全马甲|危险区|工人/.test(rehabPage), 'rehab page copy stays focused on rehabilitation');
assert.ok(/get\('view'\)\s*===\s*'rehab'/.test(route) && /rehab-only/.test(route), 'dedicated rehab route hides the industrial dashboard');
assert.ok(/REHAB_ONLY\)\{[^}]*\$\('#rehabSkeletonSlot'\)\.appendChild\(\$\('#skeleton'\)\)[^}]*\$\('#rehabCameraSlot'\)\.appendChild\(\$\('#yoloBox'\)\)/.test(inlineScripts[0][1]), 'the skeleton and existing user-activated camera demos are moved into the rehab view');
assert.ok(/get\('view'\)==='rehab'/.test(inlineModules[0][1]) && /title:\['骨骼关键点与动作演示'/.test(inlineModules[0][1]), 'rehab mode presents the original skeleton system as a movement demo');
assert.ok(/#skCards,html\.rehab-only #skeleton details/.test(html) && /score:\['动作角度评分（演示）'/.test(inlineModules[0][1]), 'rehab mode excludes occupational criteria and labels posture scores as demos');
assert.ok(/skCam[\s\S]*aria-pressed="false"/.test(html) && /skCam'\)\.onclick=\(\)=>live\|\|starting\?stopLive\(\):startLive\(\)/.test(inlineModules[0][1]), 'the skeleton camera is user-started, exposes its active state, and can be stopped while loading');
assert.ok(/isSecureContext/.test(inlineModules[0][1]) && /NotAllowedError:'cameraDenied'/.test(inlineModules[0][1]) && /NotFoundError:'cameraMissing'/.test(inlineModules[0][1]) && /NotReadableError:'cameraBusy'/.test(inlineModules[0][1]) && /vid\.srcObject=null/.test(inlineModules[0][1]), 'skeleton camera reports secure-context, denied, missing, busy states and releases the video on stop');
assert.ok(/<video id="skVideo" autoplay playsinline muted hidden>/.test(html) && /stream=requestedStream;live=true;vid\.srcObject=stream;vid\.hidden=false;cx\.clearRect\(0,0,cv\.width,cv\.height\);/.test(inlineModules[0][1]), 'skeleton camera preview is autoplay-enabled and revealed immediately without the simulation canvas covering it');
assert.ok(inlineModules[0][1].includes("window.dispatchEvent(new CustomEvent('app:camera-starting',{detail:{owner:'skeleton'}}))") && inlineModules[0][1].includes("window.addEventListener('app:camera-starting'") && vision.includes("window.dispatchEvent(new CustomEvent('app:camera-starting', { detail: { owner: 'vision' } }))") && vision.includes("window.addEventListener('app:camera-starting'"), 'skeleton and vision camera demos coordinate exclusive camera ownership');
assert.ok(dictionaries.zh.visionCameraBusy && dictionaries.en.visionCameraBusy && dictionaries.ko.visionCameraBusy, 'camera busy errors are translated into actionable guidance in all supported languages');
assert.ok(/stage==='model'&&stream\)\{starting=false;live=true;run=false;vid\.hidden=false;[\s\S]*?errD=t\('modelUnavailable'\)[\s\S]*?return\}/.test(inlineModules[0][1]), 'pose-model failures retain the local camera preview and stop control');
assert.ok(/catch\(e\)\{run=false;cx\.clearRect\(0,0,cv\.width,cv\.height\);errD=t\('modelUnavailable'\);stKey='err';gaitStatusKey='gaitModelUnavailable';renderGait\(\);stat\(\);return\}/.test(inlineModules[0][1]), 'pose inference errors reveal the camera and disable gait estimates instead of leaving the simulated skeleton over it');
assert.ok(/html\.rehab-only header\{position:relative\}/.test(html) && /#skeleton \.sk-stage video\{z-index:0\}#skeleton \.sk-stage canvas\{z-index:1;background:transparent;pointer-events:none\}/.test(html), 'rehab header and pose overlay do not obscure the camera preview');
assert.ok(inlineModules[0][1].includes('./models/pose_landmarker_lite.task'), 'skeleton model fallback uses the checked-in pose model');
assert.ok(/if\(EDGE&&!REHAB_ONLY\)/.test(inlineScripts[0][1]), 'the rehab-only route does not emit worksite telemetry');
assert.ok(/no dedicated helmet|no dedicated helmet|安全马甲识别模型/.test(industryPage), 'industry page discloses missing dedicated PPE models');
assert.ok(!modelNames.some(name => /helmet|vest|ppe/i.test(name)), 'no dedicated helmet, vest, or PPE model is present');
assert.ok(originalSplit.includes('id="split"') && originalSplit.includes('center-twin.html'), 'original split page remains available unchanged as the source demo');

console.log(`PASS: app scripts parse; ${referenceKeys.length} translations match across 3 languages; ${ids.length} unique IDs; gait rhythm demo, rehab timer, feature map, separated routes, camera controls, privacy boundaries, and accessibility checked.`);
