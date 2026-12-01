// A single on-demand renderer is shared by the title scene and the village viewer.
// The fallback image stays available when WebGL or a model cannot load.
const assetBase = new URL('./assets/village-3d/', import.meta.url);
const modelGroups = [
  ['마을 풍경', 'backgrounds', [
    ['village_painted_background', '마을 전경'],
    ['01_village_sky_panorama', '하늘과 언덕'],
    ['02_village_delivery_road', '마을 배달길'],
    ['03_post_office_interior', '우편 분류실']
  ]],
  ['건물과 시설', 'buildings', [
    ['white-key-house', '흰 건반집'],
    ['black-key-house', '검은 건반집'],
    ['village-post-office', '마을 우체국'],
    ['postal-sorting-house', '우편 분류소'],
    ['music-shop', '음악 상점']
  ]],
  ['우편 소품과 식물', 'props', [
    ['mailbox', '우체통'], ['envelope', '편지 봉투'],
    ['address_book', '주소록'], ['delivery_stamp', '우편 도장'],
    ['delivery_satchel', '배달 가방'], ['nameplate_blank', '빈 문패'],
    ['wayfinding_sign_blank', '방향 표지판'], ['parcel', '소포'],
    ['village_tree', '마을 나무'], ['flower_bush', '꽃덤불']
  ]]
];
const entries = modelGroups.flatMap(([, folder, models]) =>
  models.map(([name, label]) => ({ key: `${folder}/${name}`, folder, name, label }))
);
const defaultKey = 'backgrounds/village_painted_background';
const hero = document.querySelector('.village-world[data-model]');
let runtimePromise;
let runtime;
let dialog;
let activeSelect;
let status;
let modalStage;
let currentKey = defaultKey;
let returnFocus;
let modalOpen = false;
let selectedVersion = 0;
let heroVisible = false;
let pendingFrame = 0;
let activeHost;
let resizeObserver;

function entryFor(key) {
  return entries.find((entry) => entry.key === key) || entries[0];
}

function modelURL(entry) {
  return new URL(`${entry.key}.glb`, assetBase).href;
}

function posterURL(entry) {
  return new URL(`${entry.key}.webp`, assetBase).href;
}

function canRender() {
  const titleVisible = heroVisible && (!document.body.dataset.screen || document.body.dataset.screen === 'title');
  return !document.hidden && (modalOpen || titleVisible);
}

function scheduleRender() {
  if (pendingFrame || !runtime || !canRender() || runtime.lost) return;
  pendingFrame = requestAnimationFrame(() => {
    pendingFrame = 0;
    if (!runtime || !canRender() || runtime.lost) return;
    if (activeHost && runtime.key !== activeHost.dataset.worldKey) return;
    runtime.renderer.render(runtime.scene, runtime.camera);
    if (runtime.model && activeHost) {
      activeHost.classList.add('world-ready');
      activeHost.setAttribute('aria-busy', 'false');
    }
  });
}

function disposeModel(model) {
  const materials = new Set();
  const geometries = new Set();
  const textures = new Set();
  model.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (object.material) {
      const values = Array.isArray(object.material) ? object.material : [object.material];
      values.forEach((material) => materials.add(material));
    }
  });
  materials.forEach((material) => {
    Object.values(material).forEach((value) => {
      if (value && value.isTexture) textures.add(value);
    });
    material.dispose();
  });
  textures.forEach((texture) => texture.dispose());
  geometries.forEach((geometry) => geometry.dispose());
}

async function ensureRuntime() {
  if (runtime) return runtime;
  if (runtimePromise) return runtimePromise;
  runtimePromise = import('./assets/vendor/village-three.js').then((THREE) => {
    const renderer = new THREE.WebGLRenderer({
      alpha: true, antialias: true, powerPreference: 'low-power',
      preserveDrawingBuffer: false
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, innerWidth < 600 ? 1.25 : 1.5));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    const canvas = renderer.domElement;
    canvas.className = 'village-world-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', '돌려 볼 수 있는 입체 음악 마을');
    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 200);
    scene.add(new THREE.HemisphereLight(0xe9f7ff, 0xb8aa8a, 2.0));
    const key = new THREE.DirectionalLight(0xffefcf, 2.5);
    key.position.set(-5, 8, 7);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xc5eaff, 1.25);
    fill.position.set(6, 4, 1);
    scene.add(fill);
    const rim = new THREE.DirectionalLight(0xffffff, 1.1);
    rim.position.set(0, 6, -6);
    scene.add(rim);
    const controls = new THREE.OrbitControls(camera, canvas);
    controls.enableDamping = false;
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.autoRotate = false;
    controls.minPolarAngle = Math.PI * 0.08;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minZoom = 0.6;
    controls.maxZoom = 3.2;
    controls.addEventListener('change', scheduleRender);
    const value = {
      THREE, renderer, scene, camera, controls,
      loader: new THREE.GLTFLoader(), model: null,
      bounds: null, span: 1, lost: false, key: ''
    };
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      value.lost = true;
      if (activeHost) activeHost.classList.remove('world-ready');
      if (status && modalOpen) status.textContent = '입체 화면이 잠시 멈췄어요. 사진으로 계속 볼 수 있어요.';
    });
    canvas.addEventListener('webglcontextrestored', () => {
      value.lost = false;
      scheduleRender();
      if (status && modalOpen) status.textContent = '한 손가락으로 돌리고, 두 손가락으로 크기를 조절해요.';
    });
    runtime = value;
    return value;
  }).catch((error) => {
    runtimePromise = null;
    throw error;
  });
  return runtimePromise;
}

function viewDirection(entry, THREE) {
  if (entry.name === 'village_painted_background') return new THREE.Vector3(0.18, 0.55, 1).normalize();
  if (entry.folder === 'backgrounds') return new THREE.Vector3(0.08, 0.42, 1).normalize();
  return new THREE.Vector3(0.46, 0.40, 1).normalize();
}

function fitCamera(reset = true) {
  if (!runtime || !activeHost || !runtime.bounds) return;
  const { THREE, bounds, camera, controls } = runtime;
  const rect = activeHost.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return;
  runtime.renderer.setSize(rect.width, rect.height, false);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const extent = Math.max(size.x, size.y, size.z, 0.1);
  const entry = entryFor(runtime.key);
  if (reset) {
    const direction = viewDirection(entry, THREE);
    camera.position.copy(center).addScaledVector(direction, extent * 2.8);
    camera.up.set(0, 1, 0);
    camera.lookAt(center);
    camera.zoom = 1;
    controls.target.copy(center);
    controls.update();
    camera.updateMatrixWorld();
  }
  const inverse = camera.quaternion.clone().invert();
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const x of [bounds.min.x, bounds.max.x]) {
    for (const y of [bounds.min.y, bounds.max.y]) {
      for (const z of [bounds.min.z, bounds.max.z]) {
        const point = new THREE.Vector3(x, y, z).sub(center).applyQuaternion(inverse);
        minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
        minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
      }
    }
  }
  const aspect = rect.width / rect.height;
  const halfHeight = Math.max((maxY - minY) / 2, (maxX - minX) / (2 * aspect), 0.1) * 1.12;
  camera.left = -halfHeight * aspect;
  camera.right = halfHeight * aspect;
  camera.top = halfHeight;
  camera.bottom = -halfHeight;
  camera.near = 0.01;
  camera.far = extent * 12 + 40;
  camera.updateProjectionMatrix();
  runtime.span = extent;
  if (reset) controls.saveState();
  scheduleRender();
}

function attachCanvas(host) {
  if (activeHost && activeHost !== host) activeHost.classList.remove('world-ready');
  activeHost = host;
  if (resizeObserver) resizeObserver.disconnect();
  host.append(runtime.renderer.domElement);
  runtime.controls.enabled = modalOpen;
  runtime.renderer.domElement.tabIndex = modalOpen ? 0 : -1;
  runtime.renderer.domElement.setAttribute('aria-hidden', modalOpen ? 'false' : 'true');
  resizeObserver = new ResizeObserver(() => fitCamera(false));
  resizeObserver.observe(host);
}

async function showModel(key, host) {
  const version = ++selectedVersion;
  const entry = entryFor(key);
  host.dataset.worldKey = entry.key;
  host.classList.remove('world-ready');
  host.setAttribute('aria-busy', 'true');
  try {
    const value = await ensureRuntime();
    if (version !== selectedVersion) return;
    attachCanvas(host);
    if (value.key === entry.key && value.model) {
      fitCamera();
      host.setAttribute('aria-busy', 'false');
      if (modalOpen && status) status.textContent = '한 손가락으로 돌리고, 두 손가락으로 크기를 조절해요.';
      return;
    }
    const gltf = await value.loader.loadAsync(modelURL(entry));
    if (version !== selectedVersion) {
      disposeModel(gltf.scene);
      return;
    }
    if (value.model) {
      value.scene.remove(value.model);
      disposeModel(value.model);
    }
    value.model = gltf.scene;
    value.scene.add(value.model);
    value.key = entry.key;
    value.bounds = new value.THREE.Box3().setFromObject(value.model);
    fitCamera();
    host.setAttribute('aria-busy', 'false');
    if (modalOpen && status) status.textContent = '한 손가락으로 돌리고, 두 손가락으로 크기를 조절해요.';
  } catch (error) {
    if (version !== selectedVersion) return;
    host.classList.remove('world-ready');
    host.setAttribute('aria-busy', 'false');
    host.dataset.worldState = 'poster';
    if (status && modalOpen) status.textContent = '이 기기에서는 사진으로 보여 드려요. 다른 마을 장면도 골라 보세요.';
    console.info('Village scene uses its image fallback.', error.message);
  }
}

function selectModel(key) {
  currentKey = entryFor(key).key;
  const entry = entryFor(currentKey);
  activeSelect.value = currentKey;
  dialog.querySelector('.world3d-model-title').textContent = entry.label;
  const poster = modalStage.querySelector('img');
  poster.src = posterURL(entry);
  poster.alt = entry.label + '의 입체 모델 이미지';
  status.textContent = '마을 장면을 불러오고 있어요.';
  dialog.querySelectorAll('[data-world-scene]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.worldScene === currentKey));
  });
  showModel(currentKey, modalStage);
}

function createDialog() {
  dialog = document.createElement('dialog');
  dialog.className = 'world3d-dialog';
  dialog.setAttribute('aria-labelledby', 'world3d-title');
  dialog.setAttribute('aria-describedby', 'world3d-instructions');
  dialog.innerHTML = `
    <header class="world3d-heading">
      <h2 id="world3d-title">마을 둘러보기</h2>
      <button type="button" class="world3d-close" aria-label="마을 둘러보기 닫기">닫기</button>
    </header>
    <div class="world3d-scene-tabs" aria-label="마을 풍경"></div>
    <label class="world3d-picker">살펴볼 장소와 물건 <select aria-label="살펴볼 장소와 물건"></select></label>
    <div class="world3d-stage"><img alt="" decoding="async"></div>
    <div class="world3d-bottom">
      <p class="world3d-model-title"></p>
      <div class="world3d-actions" aria-label="입체 화면 조작">
        <button type="button" data-world-turn="-1" aria-label="왼쪽으로 돌리기">왼쪽 회전</button>
        <button type="button" data-world-turn="1" aria-label="오른쪽으로 돌리기">오른쪽 회전</button>
        <button type="button" data-world-zoom="1.2" aria-label="확대">확대</button>
        <button type="button" data-world-zoom="0.833333" aria-label="축소">축소</button>
        <button type="button" data-world-reset>처음 시점</button>
      </div>
      <p id="world3d-instructions" class="world3d-status" role="status" aria-live="polite"></p>
    </div>`;
  activeSelect = dialog.querySelector('select');
  status = dialog.querySelector('.world3d-status');
  modalStage = dialog.querySelector('.world3d-stage');
  modelGroups.forEach(([title, folder, models]) => {
    const group = document.createElement('optgroup');
    group.label = title;
    models.forEach(([name, label]) => {
      const option = document.createElement('option');
      option.value = folder + '/' + name;
      option.textContent = label;
      group.append(option);
    });
    activeSelect.append(group);
  });
  const tabs = dialog.querySelector('.world3d-scene-tabs');
  modelGroups[0][2].forEach(([name, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.dataset.worldScene = 'backgrounds/' + name;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => selectModel(button.dataset.worldScene));
    tabs.append(button);
  });
  activeSelect.addEventListener('change', () => selectModel(activeSelect.value));
  dialog.querySelector('.world3d-close').addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  dialog.addEventListener('close', () => { if (modalOpen && !dialog.open) close(); });
  dialog.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || !runtime || !runtime.model || runtime.lost) return;
    if (button.hasAttribute('data-world-reset')) fitCamera();
    if (button.hasAttribute('data-world-turn')) {
      const relative = runtime.camera.position.clone().sub(runtime.controls.target);
      relative.applyAxisAngle(new runtime.THREE.Vector3(0, 1, 0), Number(button.dataset.worldTurn) * 0.28);
      runtime.camera.position.copy(runtime.controls.target).add(relative);
      runtime.controls.update();
      scheduleRender();
    }
    if (button.hasAttribute('data-world-zoom')) {
      runtime.camera.zoom = Math.max(0.6, Math.min(3.2, runtime.camera.zoom * Number(button.dataset.worldZoom)));
      runtime.camera.updateProjectionMatrix();
      scheduleRender();
    }
  });
  // The game's document keyboard handler must not receive keys from this dialog.
  document.addEventListener('keydown', (event) => {
    if (!modalOpen) return;
    event.stopImmediatePropagation();
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    if (event.key === 'Tab') {
      const focusable = [...dialog.querySelectorAll('button, select, canvas[tabindex="0"]')].filter((element) => !element.disabled);
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
  }, true);
  document.body.append(dialog);
}

function open(key = defaultKey) {
  if (!dialog) createDialog();
  if (modalOpen) { selectModel(key); return; }
  returnFocus = document.activeElement;
  modalOpen = true;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else { dialog.setAttribute('open', ''); dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true'); }
  document.body.classList.add('world3d-is-open');
  selectModel(key);
  dialog.querySelector('.world3d-close').focus();
}

function close() {
  if (!modalOpen) return;
  modalOpen = false;
  selectedVersion++;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
  document.body.classList.remove('world3d-is-open');
  modalStage.classList.remove('world-ready');
  if (returnFocus && returnFocus.isConnected) returnFocus.focus();
  if (hero && heroVisible) showModel(heroKey(), hero);
  else if (runtime) {
    runtime.controls.enabled = false;
    runtime.renderer.domElement.remove();
  }
}

function heroKey() {
  if (!hero) return defaultKey;
  const path = hero.dataset.model || '';
  return entries.find((entry) => path.includes(entry.key + '.glb') || path === entry.key)?.key || defaultKey;
}

function mount() {
  if (!hero) return;
  const observer = new IntersectionObserver((records) => {
    heroVisible = records.some((record) => record.isIntersecting && record.intersectionRatio > 0);
    if (heroVisible && !modalOpen && !document.hidden) showModel(heroKey(), hero);
  }, { threshold: 0.01 });
  observer.observe(hero);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && pendingFrame) { cancelAnimationFrame(pendingFrame); pendingFrame = 0; }
  if (!document.hidden) {
    if (!modalOpen && heroVisible && hero) showModel(heroKey(), hero);
    else scheduleRender();
  }
});

document.addEventListener('village-world-open', (event) => open(event.detail?.key || defaultKey));

window.VillageWorld = Object.freeze({ open, close, models: entries.map(({ key, label }) => ({ key, label })) });
if ('requestIdleCallback' in window) requestIdleCallback(mount, { timeout: 1800 });
else requestAnimationFrame(mount);
