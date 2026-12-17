import * as THREE from 'three';

// Deterministic tissue maps generated locally; no downloaded textures or models.
function tissueMaps() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(512, 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x) * 4;
    const grain = (Math.sin(x * 127.1 + y * 311.7) * 43758.5453) % 1;
    const fibers = Math.sin(x * .32 + 4 * Math.sin(y * .024) + y * .075);
    const mottling = Math.sin(x * .035) * Math.sin(y * .027 + Math.sin(x * .018));
    pixels.data[i] = 115 + mottling * 24 + fibers * 7 + grain * 8;
    pixels.data[i + 1] = 38 + mottling * 9 + fibers * 3;
    pixels.data[i + 2] = 48 + mottling * 12 + grain * 4;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  const bump = map.clone();
  bump.colorSpace = THREE.NoColorSpace;
  return {map, bump};
}

// Double contraction ("lub-dub") within each one-second cycle. Shared by the
// organ, the pulsing HEARTBEAT title and the ECG trace so all three stay locked.
export function beatAt(seconds) {
  const p = ((seconds % 1) + 1) % 1;
  return Math.exp(-(((p - .08) / .06) ** 2)) + .4 * Math.exp(-(((p - .26) / .09) ** 2));
}

// Stylized electrocardiogram on the same phase: P wave, sharp QRS, T wave.
export function ecgAt(seconds) {
  const p = ((seconds % 1) + 1) % 1;
  const g = (c, w) => Math.exp(-(((p - c) / w) ** 2));
  return .12 * (g(.955, .025) + g(-.045, .025)) - .16 * g(.055, .008)
    + g(.075, .009) - .32 * g(.096, .01) + .27 * g(.27, .045);
}

// Stylized anatomical sculpture: tapered ventricular mass, atria and open vessels.
export function createNeuralHeart() {
  const root = new THREE.Group();
  const organ = new THREE.Group();
  organ.rotation.z = -.2;
  root.add(organ);
  const maps = tissueMaps();
  const muscle = new THREE.MeshPhysicalMaterial({color: 0xf2b6b0, map: maps.map,
    bumpMap: maps.bump, bumpScale: .09, roughness: .49, metalness: 0,
    clearcoat: .22, clearcoatRoughness: .28, emissive: 0x26040a, emissiveIntensity: .16});
  const blue = new THREE.MeshPhysicalMaterial({color: 0x53677d, roughness: .5, metalness: 0,
    bumpMap: maps.bump, bumpScale: .035, side: THREE.DoubleSide});
  const artery = new THREE.MeshPhysicalMaterial({color: 0xad5d62, roughness: .46, metalness: 0,
    bumpMap: maps.bump, bumpScale: .04, side: THREE.DoubleSide});
  const mass = (position, scale, material = muscle) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 40), material);
    mesh.position.set(...position); mesh.scale.set(...scale); organ.add(mesh); return mesh;
  };
  // The apex bends leftward and tapers, unlike the symmetric symbol for a heart.
  const ventricle = new THREE.SphereGeometry(1, 72, 64);
  const pos = ventricle.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i), taper = .64 + .36 * (y + 1) / 2;
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setXYZ(i, x * 2.05 * taper + .6 * (1 - y) ** 1.6,
      y * 2.65 - .7, z * 1.35 * taper + .025 * Math.sin(y * 12 + x * 5));
  }
  ventricle.computeVertexNormals();
  organ.add(new THREE.Mesh(ventricle, muscle));
  mass([-1.05, -.25, .22], [1.05, 1.8, 1.05]); // right ventricle
  mass([-1.45, 1.35, -.08], [.92, 1, .92]); // right atrium
  mass([.9, 1.6, -.38], [1.05, .82, .82]); // left atrium
  mass([1.25, 1.7, .45], [.6, .43, .55]); // auricle
  const vessel = (pts, radius, material, parent = organ) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
    const geometry = new THREE.TubeGeometry(curve, 64, radius, 16, false);
    // Gently taper vessels and introduce organic wall variation.
    const vertices = geometry.attributes.position;
    const center = new THREE.Vector3();
    for (let i = 0; i <= 64; i++) {
      curve.getPointAt(i / 64, center);
      const scale = 1 - .18 * i / 64 + .025 * Math.sin(i * .6);
      for (let j = 0; j <= 16; j++) {
        const n = i * 17 + j;
        vertices.setXYZ(n, center.x + (vertices.getX(n) - center.x) * scale,
          center.y + (vertices.getY(n) - center.y) * scale,
          center.z + (vertices.getZ(n) - center.z) * scale);
      }
    }
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, material);
    // Recessed dark lumen at the exposed tip makes vessels read as hollow tissue.
    if (radius > .1) {
      const end = curve.getPointAt(.985), tangent = curve.getTangentAt(1);
      const lumen = new THREE.Mesh(new THREE.CircleGeometry(radius * .65, 24),
        new THREE.MeshBasicMaterial({color: 0x200b14, side: THREE.DoubleSide}));
      lumen.position.copy(end);
      lumen.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), tangent);
      parent.add(lumen);
    }
    parent.add(mesh); return curve;
  };
  // Aortic arch and its three superior branches; pulmonary trunk and venae cavae.
  vessel([[.1, 1, -.1], [.1, 2.6, -.15], [.55, 3.45, -.2], [1.5, 3.35, -.5], [1.8, 1.6, -.95]], .4, artery);
  vessel([[.55, 3.2, -.2], [.35, 3.9, -.15], [.2, 4.35, -.2]], .15, artery);
  vessel([[.95, 3.4, -.3], [1.05, 4, -.3], [1.15, 4.45, -.4]], .13, artery);
  vessel([[1.4, 3.3, -.4], [1.7, 3.95, -.5], [2.05, 4.25, -.6]], .14, artery);
  vessel([[-.7, .9, 1], [-.75, 2.1, .9], [.05, 2.8, .85], [1.6, 2.65, .4]], .36, blue);
  vessel([[0, 2.7, .8], [-.9, 2.95, .2], [-2.35, 2.6, -.1]], .27, blue);
  vessel([[-1.5, 1.25, -.25], [-1.8, 2.4, -.5], [-1.7, 3.55, -.7]], .34, blue);
  vessel([[-1.5, .7, -.5], [-1.85, -.6, -.7], [-1.7, -1.7, -.8]], .3, blue);
  // Coronary arteries follow the anterior interventricular groove and branch.
  for (let side of [-1, 1]) {
    vessel([[0, 1.25, 1.16], [side * .7, .65, 1.38], [side * 1.3, -.3, 1.24], [side * .8 + .7, -1.75, .95]], .055, artery);
    for (let i = 0; i < 4; i++) {
      const y = .65 - i * .5;
      vessel([[side * (.55 + i * .15), y, 1.36], [side * 1.3, y - .15, 1.17], [side * 1.65, y - .6, .82]], .025, artery);
    }
  }
  vessel([[0, 1.2, 1.28], [.1, .15, 1.43], [.45, -1.3, 1.22], [1.1, -2.8, .6]], .07, artery);

  // Conduction front propagates from the cardiac plexus into branching axons.
  const paths = [];
  const nerveMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: {uPhase: {value: 0}, uStrength: {value: 1}},
    vertexShader: `attribute float aDistance; varying float vDistance;
      void main(){ vDistance=aDistance; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `uniform float uPhase; uniform float uStrength; varying float vDistance;
      void main(){
        float d = fract(uPhase - vDistance * .075);
        float wave = exp(-d * 20.);
        vec3 col = mix(vec3(.2,.55,.58),vec3(.7,1.,.9),wave);
        gl_FragColor=vec4(col*(.9+wave*1.5),(.55+wave*.45)*uStrength);
      }`,
  });
  const nerve = (pts, distance = 0) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)));
    const samples = curve.getPoints(40), distances = [distance];
    for(let i=1;i<samples.length;i++) distances.push(distances[i-1]+samples[i].distanceTo(samples[i-1]));
    const geometry = new THREE.BufferGeometry().setFromPoints(samples);
    geometry.setAttribute('aDistance', new THREE.Float32BufferAttribute(distances,1));
    root.add(new THREE.Line(geometry, nerveMaterial));
    paths.push(curve);
    return distances.at(-1);
  };
  // Branches are deliberately asymmetric and increasingly fine toward their tips.
  const branch = (from, angle, length, depth, distance, seed) => {
    const end = [from[0]+Math.cos(angle)*length, from[1]+Math.sin(angle)*length,
      from[2]+Math.sin(seed*2.7)*.32];
    const mid = [(from[0]+end[0])*.5, (from[1]+end[1])*.5+.13*Math.sin(seed), from[2]-.12];
    const traveled = nerve([from,mid,end],distance);
    if(depth>0) {
      branch(end,angle+.38+Math.sin(seed)*.18,length*.59,depth-1,traveled,seed+2);
      branch(end,angle-.48,length*.66,depth-1,traveled,seed+5);
    }
  };
  for (const side of [-1,1]) {
    // Long vagal bundles and a central sympathetic chain behind the organ.
    for(let strand=0;strand<3;strand++) {
      const offset=strand*.075;
      nerve([[side*(.5+offset),.9,-1.7],[side*(.9+offset),3,-1.8],
        [side*(.65+offset),5,-1.7],[side*(.95+offset),7.5,-2]]);
      nerve([[side*(.5+offset),1,-1.8],[side*(.7+offset),-1,-1.8],
        [side*(.5+offset),-3.8,-1.9],[side*(.8+offset),-6.5,-2]]);
    }
    for(let i=0;i<8;i++) {
      const y=4.8-i*1.32, x=side*(2.1+Math.sin(i*.8)*.3);
      const distance=nerve([[side*.45,.8,-1.6],[side*1.4,y*.6,-1.7],[x,y,-1.5]]);
      branch([x,y,-1.5],side===1 ? (i-3.5)*-.095 : Math.PI+(i-3.5)*.095,
        1.6+(i%3)*.16,3,distance,i+side*10);
    }
  }
  // A short luminous trail rather than isolated dots marks each travelling impulse.
  const trailCount = 7;
  const signals = new Float32Array(paths.length * trailCount * 3);
  const colors = new Float32Array(signals.length);
  for(let i=0;i<paths.length;i++) for(let j=0;j<trailCount;j++) {
    const fade=(1-j/trailCount)**2;
    colors.set([.45*fade,.95*fade,.8*fade],(i*trailCount+j)*3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position',new THREE.BufferAttribute(signals,3));
  sg.setAttribute('color',new THREE.BufferAttribute(colors,3));
  const signalMaterial = new THREE.PointsMaterial({vertexColors:true,size:.065,
    transparent:true,opacity:.9,depthWrite:false,blending:THREE.AdditiveBlending});
  root.add(new THREE.Points(sg,signalMaterial));
  const scratch = new THREE.Vector3();
  return {root, update(seconds, engaged, idle, kick) {
    const p = seconds % 1;
    const beat = beatAt(seconds);
    const k = beat * (.035 + engaged * .035) + kick * .025;
    organ.scale.set(1 + k, 1 - k * .35, 1 + k * .7);
    root.rotation.y = -.16 + Math.sin(seconds * .18) * .1;
    muscle.emissiveIntensity = .12 + beat * .12 + kick * .16;
    nerveMaterial.uniforms.uPhase.value = p; nerveMaterial.uniforms.uStrength.value = .7 + engaged * .25 + kick * .5;
    for (let i = 0; i < paths.length; i++) {
      for(let j=0;j<trailCount;j++) { paths[i].getPoint((p + i * .037 - j * .012 + 1) % 1, scratch); scratch.toArray(signals, (i * trailCount + j) * 3); }
    }
    sg.attributes.position.needsUpdate = true;
    return beat;
  }};
}
