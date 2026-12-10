import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { NftId } from '../game/state';
import type { Side } from '../game/rng';
import { crand } from '../game/rng';
import { coinMaterials, feltTexture, labelTexture, softDot, stripeTexture, woodTexture } from './textures';

const COIN_R = 0.62, COIN_T = 0.085, REST_Y = 0.98;
const TAU = Math.PI * 2;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

interface FlipAnim {
  phase: 'air' | 'settle';
  u: number; T: number; start: number; total: number; target: number; h: number; tension: number;
  s: number; settleDur: number; yaw0: number;
  onLand: () => void; resolve: () => void;
}

interface Bit { mesh: THREE.InstancedMesh; p: Float32Array; v: Float32Array; r: Float32Array; w: Float32Array; life: number; floor: boolean; count: number }

export class World {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.1, 600);
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private timer = new THREE.Timer();
  private sky!: THREE.ShaderMaterial;
  private anchor = new THREE.Group();
  private yaw = new THREE.Group();
  private flipper = new THREE.Group();
  private coinMeshes: THREE.Mesh[] = [];
  private shadowBlob!: THREE.Mesh;
  private lantern!: THREE.PointLight;
  private lanternGlass!: THREE.MeshStandardMaterial;
  private dust!: THREE.Points;
  private tumble!: THREE.Group;
  private tumbleT = -6;
  private anim: FlipAnim | null = null;
  private bits: Bit[] = [];
  private tension = 0; private tensionTarget = 0;
  private pointer = new THREE.Vector2();
  private shake = 0; private punch = 0;
  private flash!: THREE.PointLight;
  // Where on screen the coin should sit (the free area between HUD panels) and how big.
  private focus = { cx: 0, cy: 0, px: 0 };
  private view = { x: 0, y: 0, d: 6 };
  private lookY = REST_Y;
  private skinCache = new Map<NftId, ReturnType<typeof coinMaterials>>();
  private badgeGeo: THREE.ExtrudeGeometry;

  constructor(canvas: HTMLCanvasElement) {
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, mobile ? 1.5 : 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.4, 0.5, 0.95);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.buildSky();
    this.buildDesert();
    this.buildTable();
    this.buildCoin();
    this.buildDust();
    this.buildLights();
    this.badgeGeo = this.makeBadgeGeo();

    addEventListener('resize', () => this.resize());
    addEventListener('pointermove', e => this.pointer.set(e.clientX / innerWidth * 2 - 1, e.clientY / innerHeight * 2 - 1));
    this.resize();
    this.renderer.setAnimationLoop(ts => this.tick(ts));
  }

  // ---------- construction ----------
  private buildSky() {
    this.sky = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uTension: { value: 0 }, uSun: { value: new THREE.Vector3(-0.35, 0.07, -1).normalize() }, uTime: { value: 0 } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
      fragmentShader: `
        varying vec3 vDir; uniform float uTension; uniform vec3 uSun; uniform float uTime;
        float hash(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
        void main(){
          float h = vDir.y;
          vec3 horizon = mix(vec3(1.0,0.56,0.28), vec3(0.95,0.25,0.18), uTension);
          vec3 mid     = mix(vec3(0.78,0.30,0.42), vec3(0.45,0.10,0.22), uTension);
          vec3 top     = mix(vec3(0.10,0.08,0.24), vec3(0.05,0.02,0.10), uTension);
          vec3 col = h < 0.0 ? horizon * 0.85 : mix(horizon, mid, smoothstep(0.0, 0.18, h));
          col = mix(col, top, smoothstep(0.15, 0.7, h));
          float d = max(dot(vDir, uSun), 0.0);
          col += vec3(1.0,0.55,0.25) * pow(d, 8.0) * 0.55 + vec3(1.0,0.75,0.45) * pow(d, 64.0) * 0.9;
          vec3 sp = floor(vDir * 420.0);
          float s = step(0.9975, hash(sp)) * smoothstep(0.25, 0.75, h);
          col += vec3(s) * (0.6 + 0.4 * sin(uTime * 2.0 + hash(sp) * 30.0));
          gl_FragColor = vec4(col, 1.0);
        }`,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(400, 48, 24), this.sky);
    this.scene.add(dome);
    this.scene.fog = new THREE.Fog(0xb85a40, 60, 320);

    // sun disc (bloom picks it up)
    const sun = new THREE.Mesh(new THREE.CircleGeometry(16, 48), new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.8, 0.8), fog: false }));
    const dir = (this.sky.uniforms.uSun.value as THREE.Vector3).clone();
    sun.position.copy(dir.multiplyScalar(330));
    sun.lookAt(0, 0, 0);
    this.scene.add(sun);

    // environment map for metal reflections, rendered from the sky itself
    const pm = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), this.sky.clone()));
    const glow = new THREE.Mesh(new THREE.SphereGeometry(1.2, 16, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3, 1.5) }));
    glow.position.set(-3, 0.8, -9); envScene.add(glow);
    const key = new THREE.Mesh(new THREE.PlaneGeometry(6, 3), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.9, 1.6), side: THREE.DoubleSide }));
    key.position.set(3, 6, 5); key.lookAt(0, 0, 0); envScene.add(key);
    this.scene.environment = pm.fromScene(envScene, 0.03).texture;
  }

  private buildDesert() {
    const geo = new THREE.PlaneGeometry(600, 600, 120, 120);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const far = Math.min(1, Math.hypot(x, z) / 40);
      pos.setY(i, (Math.sin(x * 0.05) * Math.cos(z * 0.04) * 1.6 + Math.sin(x * 0.13 + z * 0.07) * 0.6) * far);
    }
    geo.computeVertexNormals();
    const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xa8603a, roughness: 1 }));
    ground.position.y = -1.6;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // mesas and buttes on the horizon
    const mesaMat = (c: number) => new THREE.MeshStandardMaterial({ color: c, roughness: 1, flatShading: true });
    const mesas: [number, number, number, number, number][] = [
      [-120, -210, 70, 34, 0x6b2f24], [-40, -260, 110, 48, 0x5a2620], [70, -230, 60, 28, 0x70321f],
      [150, -190, 90, 40, 0x62291f], [-200, -160, 50, 22, 0x6e3324], [210, -120, 40, 55, 0x592420], [10, -160, 18, 30, 0x7b3a26],
    ];
    for (const [x, z, w, h, c] of mesas) {
      const s = new THREE.Shape();
      const slope = h * 0.35;
      s.moveTo(-w / 2 - slope, 0); s.lineTo(-w / 2, h * 0.92); s.lineTo(-w / 2 + w * 0.15, h);
      s.lineTo(w / 2 - w * 0.2, h); s.lineTo(w / 2, h * 0.88); s.lineTo(w / 2 + slope, 0); s.closePath();
      const m = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth: 20, bevelEnabled: false }), mesaMat(c));
      m.position.set(x, -2, z);
      this.scene.add(m);
    }

    // saguaro cacti
    const cactMat = new THREE.MeshStandardMaterial({ color: 0x3e5a3a, roughness: 0.9 });
    const cactus = (x: number, z: number, s: number) => {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 4, 6, 12), cactMat);
      trunk.position.y = 2.2; g.add(trunk);
      for (const side of [-1, 1]) {
        const h = 1.4 + (side > 0 ? 0.8 : 0);
        const elbow = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 0.8, 4, 10), cactMat);
        elbow.rotation.z = (Math.PI / 2) * side; elbow.position.set(0.55 * side, h, 0); g.add(elbow);
        const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.24, 1.3, 4, 10), cactMat);
        arm.position.set(1.0 * side, h + 0.7, 0); g.add(arm);
      }
      g.position.set(x, -1.6, z); g.scale.setScalar(s); g.rotation.y = x;
      g.traverse(o => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      this.scene.add(g);
    };
    cactus(-14, -22, 1.1); cactus(19, -30, 1.3); cactus(-34, -48, 1.7); cactus(38, -62, 2); cactus(-60, -80, 2.2); cactus(60, -40, 1.6);

    // tumbleweed
    this.tumble = new THREE.Group();
    const twMat = new THREE.LineBasicMaterial({ color: 0x8a6136, transparent: true, opacity: 0.9 });
    for (let i = 0; i < 3; i++) {
      const w = new THREE.LineSegments(new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(0.7 - i * 0.12, 1)), twMat);
      w.rotation.set(i, i * 2, i * 3); this.tumble.add(w);
    }
    this.tumble.position.set(-30, -1, -12);
    this.scene.add(this.tumble);
  }

  private buildTable() {
    const wood = woodTexture();
    wood.repeat.set(1.4, 1);
    const top = new THREE.Mesh(new THREE.BoxGeometry(9, 0.22, 5.4), new THREE.MeshStandardMaterial({ map: wood, roughness: 0.62, metalness: 0.05 }));
    top.position.set(0, -0.11, -0.4);
    top.receiveShadow = true;
    this.scene.add(top);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x3a2214, roughness: 0.8 });
    for (const [x, z] of [[-4, 2], [4, 2], [-4, -2.8], [4, -2.8]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.5, 0.3), legMat);
      leg.position.set(x, -0.95, z); this.scene.add(leg);
    }
    // felt play mat with a brass rope ring
    const felt = new THREE.Mesh(new THREE.CircleGeometry(1.45, 64), new THREE.MeshStandardMaterial({ map: feltTexture(), roughness: 0.95 }));
    felt.rotation.x = -Math.PI / 2; felt.position.y = 0.002; felt.receiveShadow = true;
    this.scene.add(felt);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.47, 0.03, 10, 96), new THREE.MeshStandardMaterial({ color: 0xc8963c, metalness: 1, roughness: 0.35 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.02;
    this.scene.add(ring);

    // contact shadow under the hovering coin
    const dot = softDot();
    this.shadowBlob = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.7), new THREE.MeshBasicMaterial({ map: dot, color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }));
    this.shadowBlob.rotation.x = -Math.PI / 2; this.shadowBlob.position.y = 0.01;
    this.scene.add(this.shadowBlob);

    // cowboy hat (lathe profile)
    const prof = [[0, 0.5], [0.22, 0.52], [0.36, 0.47], [0.4, 0.3], [0.42, 0.12], [0.44, 0.06], [0.75, 0.05], [1.0, 0.1], [1.06, 0.16], [1.08, 0.12], [1.0, 0.03], [0.7, 0.0], [0.44, 0.0]].map(([x, y]) => new THREE.Vector2(x, y));
    const hat = new THREE.Group();
    const felts = new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.9, side: THREE.DoubleSide });
    const hatBody = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), felts);
    hatBody.scale.set(1, 1, 0.82);
    hat.add(hatBody);
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.425, 0.44, 0.07, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0x24140c, roughness: 0.6 }));
    band.position.y = 0.1; band.scale.set(1, 1, 0.82); hat.add(band);
    const crease = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 8), felts);
    crease.scale.set(1.2, 0.25, 0.5); crease.position.y = 0.5; hat.add(crease);
    hat.position.set(-2.3, 0, -1.25); hat.rotation.set(0, 0.6, 0.05); hat.scale.setScalar(0.85);
    this.add(hat);

    // whiskey bottle + shot glass
    const bottleProf = [[0, 0], [0.26, 0], [0.28, 0.04], [0.28, 0.7], [0.22, 0.85], [0.09, 0.95], [0.08, 1.25], [0.095, 1.28], [0.0, 1.28]].map(([x, y]) => new THREE.Vector2(x, y));
    const bottle = new THREE.Mesh(new THREE.LatheGeometry(bottleProf, 32), new THREE.MeshPhysicalMaterial({ color: 0x9a4d12, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.72, clearcoat: 1, envMapIntensity: 2 }));
    bottle.position.set(2.35, 0, -1.4); this.add(bottle);
    const label = new THREE.Mesh(new THREE.CylinderGeometry(0.283, 0.283, 0.32, 32, 1, true, -0.9, 1.8), new THREE.MeshStandardMaterial({ map: labelTexture(), roughness: 0.8 }));
    label.position.set(2.35, 0.36, -1.4); this.add(label);
    const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.11, 0.24, 24, 1, true), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.02, transparent: true, opacity: 0.3, side: THREE.DoubleSide, envMapIntensity: 2 }));
    glass.position.set(1.85, 0.12, -0.95); this.add(glass);
    const drink = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.105, 0.1, 24), new THREE.MeshStandardMaterial({ color: 0xb8611a, roughness: 0.1, transparent: true, opacity: 0.85 }));
    drink.position.set(1.85, 0.06, -0.95); this.add(drink);

    // poker chip stacks
    const chipColors: [string, string][] = [['#b3202a', '#f3e6cf'], ['#1d3f8a', '#f3e6cf'], ['#1b1b1f', '#d9a845']];
    const chipMats = chipColors.map(([a, b]) => [
      new THREE.MeshStandardMaterial({ map: stripeTexture(a, b), roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: a, roughness: 0.5 }),
      new THREE.MeshStandardMaterial({ color: a, roughness: 0.5 }),
    ]);
    const chipGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.05, 32);
    const stacks: [number, number, number, number][] = [[1.75, 0.55, 9, 0], [2.15, 0.25, 6, 1], [1.95, 0.95, 4, 2], [-1.9, 0.75, 5, 2]];
    for (const [x, z, n, ci] of stacks) for (let i = 0; i < n; i++) {
      const chip = new THREE.Mesh(chipGeo, chipMats[ci]);
      chip.position.set(x + (crand() - 0.5) * 0.02, 0.025 + i * 0.051, z + (crand() - 0.5) * 0.02);
      chip.rotation.y = crand() * TAU; this.add(chip);
    }

    // oil lantern
    const lantern = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0x2b2420, metalness: 0.8, roughness: 0.45 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.14, 24), metal); base.position.y = 0.07; lantern.add(base);
    this.lanternGlass = new THREE.MeshStandardMaterial({ color: 0x6a3a10, emissive: new THREE.Color(1, 0.5, 0.15), emissiveIntensity: 1.2, transparent: true, opacity: 0.85, roughness: 0.1 });
    const glassL = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 0.42, 24), this.lanternGlass); glassL.position.y = 0.35; lantern.add(glassL);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.18, 24), metal); cap.position.y = 0.65; lantern.add(cap);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 6, 24, Math.PI), metal); handle.position.y = 0.74; lantern.add(handle);
    lantern.position.set(-2.5, 0, 0.2);
    this.add(lantern);
    this.lantern = new THREE.PointLight(0xffa04a, 5, 6, 1.6);
    this.lantern.position.set(-2.5, 0.4, 0.2);
    this.scene.add(this.lantern);
  }

  private add(o: THREE.Object3D) {
    o.traverse(c => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.receiveShadow = true; } });
    this.scene.add(o);
  }

  private buildCoin() {
    this.anchor.position.set(0, REST_Y, 0);
    this.scene.add(this.anchor);
    this.anchor.add(this.yaw);
    this.yaw.add(this.flipper);
    const front = new THREE.Mesh(new THREE.CircleGeometry(COIN_R, 96));
    front.position.z = COIN_T / 2;
    const back = new THREE.Mesh(new THREE.CircleGeometry(COIN_R, 96));
    back.rotation.y = Math.PI; back.position.z = -COIN_T / 2;
    const edge = new THREE.Mesh(new THREE.CylinderGeometry(COIN_R, COIN_R, COIN_T, 96, 1, true));
    edge.rotation.x = Math.PI / 2;
    this.coinMeshes = [front, back, edge];
    for (const m of this.coinMeshes) { m.castShadow = true; this.flipper.add(m); }
    this.flipper.rotation.x = 0;
  }

  setSkin(id: NftId) {
    let mats = this.skinCache.get(id);
    if (!mats) { mats = coinMaterials(id); this.skinCache.set(id, mats); }
    this.coinMeshes[0].material = mats.front;
    this.coinMeshes[1].material = mats.back;
    this.coinMeshes[2].material = mats.edge;
  }

  /** Face art of a skin as an image URL, for the pass posters. */
  previewURL(id: NftId): string {
    let mats = this.skinCache.get(id);
    if (!mats) { mats = coinMaterials(id); this.skinCache.set(id, mats); }
    return (mats.front.map!.image as HTMLCanvasElement).toDataURL('image/jpeg', 0.85);
  }

  /** Redraw coin textures once web fonts have arrived. */
  refreshSkins(current: NftId) {
    this.skinCache.forEach(m => { m.front.dispose(); m.back.dispose(); m.edge.dispose(); });
    this.skinCache.clear();
    this.setSkin(current);
  }

  private buildDust() {
    const n = 420, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { p[i * 3] = (crand() - 0.5) * 16; p[i * 3 + 1] = crand() * 5 - 0.3; p[i * 3 + 2] = (crand() - 0.5) * 12 - 2; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    this.dust = new THREE.Points(g, new THREE.PointsMaterial({ map: softDot(), size: 0.06, color: 0xffc58a, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.scene.add(this.dust);
  }

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xffb48a, 0x3a1a10, 0.4));
    const key = new THREE.DirectionalLight(0xfff1dc, 2.0);
    key.position.set(2.5, 7, 5);
    key.castShadow = true;
    const sm = matchMedia('(pointer: coarse)').matches ? 1024 : 2048;
    key.shadow.mapSize.set(sm, sm);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 });
    key.shadow.bias = -0.0004; key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xff7a3a, 2.2); // the setting sun, behind the coin
    rim.position.set(-4, 2, -9);
    this.scene.add(rim);
    this.flash = new THREE.PointLight(0xffd27a, 0, 8, 1.5);
    this.flash.position.set(0, REST_Y, 1);
    this.scene.add(this.flash);
  }

  private makeBadgeGeo() {
    const s = new THREE.Shape();
    for (let i = 0; i < 12; i++) {
      const a = Math.PI / 2 + (i * Math.PI) / 6, r = i % 2 ? 0.2 : 0.42;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      i ? s.lineTo(x, y) : s.moveTo(x, y);
    }
    s.closePath();
    return new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 });
  }

  // ---------- public effects ----------
  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Frame the coin at screen point (cx, cy) with a diameter of about px pixels. */
  setFocus(cx: number, cy: number, px: number) { this.focus = { cx, cy, px }; }

  setTension(t: number) { this.tensionTarget = reduced ? 0 : t; }

  /** Animate a toss that lands on `side`. Resolves after the coin settles. */
  flip(side: Side, streak: number, onLand: () => void): Promise<void> {
    return new Promise(resolve => {
      const cur = this.flipper.rotation.x;
      const curSide: Side = Math.round(((cur % TAU) + TAU) % TAU / Math.PI) % 2 === 0 ? 'H' : 'T';
      const halfTurns = 2 * (5 + Math.floor(crand() * 3)) + (curSide === side ? 0 : 1);
      const tension = reduced ? 0 : [0, 0, 0.3, 0.5, 0.7][Math.min(streak, 4)];
      this.anim = {
        phase: 'air', u: 0, T: reduced ? 0.6 : 1.25 + streak * 0.06, start: cur, total: halfTurns * Math.PI,
        target: cur + halfTurns * Math.PI, h: 1.55 + streak * 0.12, tension, s: 0,
        settleDur: reduced ? 0.25 : 0.7 + streak * 0.22, yaw0: (crand() - 0.5) * 0.5,
        onLand, resolve,
      };
    });
  }

  /** Gold coin shower; level 1..3 scales the count. */
  coinShower(level = 1) {
    const count = Math.min(140, 30 + level * 35);
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.075, 0.075, 0.014, 18), new THREE.MeshStandardMaterial({ color: 0xf2c14e, metalness: 1, roughness: 0.28 }), count);
    mesh.castShadow = true;
    const p = new Float32Array(count * 3), v = new Float32Array(count * 3), r = new Float32Array(count * 3), w = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      p.set([0, REST_Y, 0.1], i * 3);
      const a = crand() * TAU, sp = 1.2 + crand() * 2.2;
      v.set([Math.cos(a) * sp, 3 + crand() * 3.5, Math.sin(a) * sp * 0.6 + 0.6], i * 3);
      r.set([crand() * TAU, crand() * TAU, 0], i * 3);
      w.set([(crand() - 0.5) * 20, (crand() - 0.5) * 20, 0], i * 3);
    }
    this.scene.add(mesh);
    this.bits.push({ mesh, p, v, r, w, life: 3.6, floor: true, count });
    this.flash.intensity = 6 + level * 4;
  }

  /** Sheriff's badge appears and shatters into shards. */
  shieldBreak() {
    const mat = new THREE.MeshStandardMaterial({ color: 0xf2c14e, metalness: 1, roughness: 0.25, emissive: 0x6a3b00, emissiveIntensity: 0.6 });
    const count = 48;
    const mesh = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(0.07), mat, count);
    const p = new Float32Array(count * 3), v = new Float32Array(count * 3), r = new Float32Array(count * 3), w = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      p.set([(crand() - 0.5) * 0.6, REST_Y + (crand() - 0.5) * 0.6, 0.55], i * 3);
      const a = crand() * TAU, sp = 1.5 + crand() * 3;
      v.set([Math.cos(a) * sp, Math.sin(a) * sp + 1.5, 1 + crand() * 2], i * 3);
      r.set([crand() * TAU, crand() * TAU, crand() * TAU], i * 3);
      w.set([(crand() - 0.5) * 25, (crand() - 0.5) * 25, (crand() - 0.5) * 25], i * 3);
    }
    // brief intact badge, then the shards
    const badge = new THREE.Mesh(this.badgeGeo, mat);
    badge.position.set(0, REST_Y, 0.6); badge.scale.setScalar(0.2);
    this.scene.add(badge);
    const t0 = performance.now();
    const grow = () => {
      const k = (performance.now() - t0) / 260;
      if (k < 1) { badge.scale.setScalar(0.2 + k * 1.1); badge.rotation.y = k * 0.6; requestAnimationFrame(grow); return; }
      this.scene.remove(badge);
      this.scene.add(mesh);
      this.bits.push({ mesh, p, v, r, w, life: 1.8, floor: false, count });
      this.flash.intensity = 14; this.shake = 0.25;
    };
    grow();
  }

  lossShake() { if (!reduced) this.shake = 0.35; }

  // ---------- frame loop ----------
  private tick(ts: number) {
    this.timer.update(ts);
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const t = this.timer.getElapsed();
    this.sky.uniforms.uTime.value = t;
    this.tension += (this.tensionTarget - this.tension) * Math.min(1, dt * 2);
    this.sky.uniforms.uTension.value = this.tension;
    this.bloom.strength = 0.38 + this.tension * 0.3;

    // lantern flicker
    const fl = 0.85 + Math.sin(t * 13) * 0.05 + Math.sin(t * 29) * 0.04 + Math.sin(t * 3.1) * 0.05;
    this.lantern.intensity = 5 * fl; this.lanternGlass.emissiveIntensity = 1.2 * fl;
    this.flash.intensity *= Math.pow(0.02, dt);

    // dust drift
    const dp = this.dust.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < dp.count; i++) {
      let x = dp.getX(i) + dt * 0.12, y = dp.getY(i) + Math.sin(t * 0.6 + i) * dt * 0.05;
      if (x > 8) x = -8;
      dp.setXY(i, x, y);
    }
    dp.needsUpdate = true;

    // tumbleweed every ~18s
    this.tumbleT += dt;
    if (this.tumbleT > 18) this.tumbleT = -2;
    const tx = -34 + this.tumbleT * 4;
    this.tumble.position.set(tx, -0.95 + Math.abs(Math.sin(this.tumbleT * 3)) * 0.6, -14);
    this.tumble.rotation.z = -this.tumbleT * 5;

    this.updateCoin(dt, t);
    this.updateBits(dt);
    this.updateCamera(dt, t);
    this.composer.render(dt);
  }

  private updateCoin(dt: number, t: number) {
    const a = this.anim;
    let y = REST_Y + Math.sin(t * 1.6) * 0.035;
    if (!a) {
      this.yaw.rotation.y = Math.sin(t * 0.7) * 0.12;
      this.flipper.rotation.z = Math.sin(t * 0.9) * 0.03;
    } else if (a.phase === 'air') {
      // time-warp: slow motion around the apex when the stakes are high
      const bump = Math.exp(-Math.pow((a.u - 0.5) / 0.14, 2));
      a.u = Math.min(1, a.u + (dt / a.T) * (1 - a.tension * 0.75 * bump));
      const u = a.u;
      y = REST_Y + a.h * 4 * u * (1 - u);
      this.flipper.rotation.x = a.start + a.total * u;
      this.yaw.rotation.y = a.yaw0 * Math.sin(u * Math.PI);
      if (u >= 1) { a.phase = 'settle'; a.s = 0; this.punch = 1; a.onLand(); }
    } else {
      // the "catch": damped teeter that never crosses to the other face
      a.s += dt;
      const k = Math.min(1, a.s / a.settleDur);
      const freq = 3 + k * 6;
      this.flipper.rotation.x = a.target + 0.38 * Math.exp(-4.5 * k) * Math.sin(k * freq * Math.PI);
      this.flipper.rotation.z = 0.12 * Math.exp(-4 * k) * Math.cos(k * 14);
      y = REST_Y - 0.12 * Math.exp(-5 * k) * Math.sin(k * Math.PI * 3);
      if (k >= 1) {
        this.flipper.rotation.x = a.target % TAU;
        this.anim = null;
        a.resolve();
      }
    }
    this.anchor.position.y = y;
    const lift = (y - REST_Y) / 2;
    this.shadowBlob.scale.setScalar(1 + lift * 0.9);
    (this.shadowBlob.material as THREE.MeshBasicMaterial).opacity = 0.45 / (1 + lift * 2.5);
  }

  private updateBits(dt: number) {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(1, 1, 1), pv = new THREE.Vector3();
    this.bits = this.bits.filter(b => {
      b.life -= dt;
      if (b.life <= 0) { this.scene.remove(b.mesh); b.mesh.geometry.dispose(); (b.mesh.material as THREE.Material).dispose(); return false; }
      const fade = Math.min(1, b.life / 0.6);
      for (let i = 0; i < b.count; i++) {
        const j = i * 3;
        b.v[j + 1] -= 9.8 * dt;
        b.p[j] += b.v[j] * dt; b.p[j + 1] += b.v[j + 1] * dt; b.p[j + 2] += b.v[j + 2] * dt;
        if (b.floor && b.p[j + 1] < 0.01) { b.p[j + 1] = 0.01; b.v[j + 1] *= -0.35; b.v[j] *= 0.7; b.v[j + 2] *= 0.7; b.w[j] *= 0.6; b.w[j + 1] *= 0.6; }
        b.r[j] += b.w[j] * dt; b.r[j + 1] += b.w[j + 1] * dt; b.r[j + 2] += b.w[j + 2] * dt;
        q.setFromEuler(e.set(b.r[j], b.r[j + 1], b.r[j + 2]));
        s.setScalar(fade);
        m4.compose(pv.set(b.p[j], b.p[j + 1], b.p[j + 2]), q, s);
        b.mesh.setMatrixAt(i, m4);
      }
      b.mesh.instanceMatrix.needsUpdate = true;
      return true;
    });
  }

  private updateCamera(dt: number, t: number) {
    const a = this.anim;
    let fovTarget = 45, coinY = this.anchor.position.y;
    if (a && a.phase === 'air') fovTarget -= a.tension * 9 * Math.exp(-Math.pow((a.u - 0.5) / 0.2, 2));
    fovTarget -= this.tension * 3;
    this.camera.fov += (fovTarget - this.camera.fov) * Math.min(1, dt * 4);
    this.camera.updateProjectionMatrix();
    this.lookY += (REST_Y + (coinY - REST_Y) * 0.55 - this.lookY) * Math.min(1, dt * 6);
    this.punch *= Math.pow(0.03, dt);
    this.shake *= Math.pow(0.02, dt);
    const sx = this.shake ? Math.sin(t * 61) * this.shake * 0.15 : 0, sy = this.shake ? Math.cos(t * 47) * this.shake * 0.1 : 0;
    const w = innerWidth, h = innerHeight;
    const f = this.focus.px ? this.focus : { cx: w / 2, cy: h / 2, px: Math.min(h * 0.35, w * 0.5) };
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(22.5));
    const want = THREE.MathUtils.clamp((2 * COIN_R * h) / (2 * tanHalf * f.px), 3.2, 12);
    const k = Math.min(1, dt * 5);
    this.view.d += (want - this.view.d) * k;
    this.view.x += (w / 2 - f.cx - this.view.x) * k;
    this.view.y += (h / 2 - f.cy - this.view.y) * k;
    this.camera.setViewOffset(w, h, this.view.x, this.view.y, w, h);
    const dist = this.view.d - this.punch * 0.35 - this.tension * 0.5;
    const px = reduced ? 0 : this.pointer.x * 0.35, py = reduced ? 0 : -this.pointer.y * 0.15;
    this.camera.position.set(px + sx + Math.sin(t * 0.2) * 0.08, 1.5 + py + sy, dist);
    this.camera.lookAt(0, this.lookY - 0.05, 0);
  }
}
