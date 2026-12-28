/**
 * Weiche Schatten und Kontaktschatten auf der Tischplatte. Für jeden Punkt wird geprüft, welcher
 * Teil des Fensters (links, Mitte, rechts) und der Umgebung von Gegenständen verdeckt ist.
 * In Ruhe verfeinert sich das Bild über mehrere Bilder und kostet danach nichts mehr.
 */
import * as THREE from 'three';
import { TABLE, WINDOW_Z } from '../layout';
import { NOISE } from '../outside/shaders';

const MAX = 14;
const PASSES = 20;

const FRAG = /* glsl */ `
precision highp float; varying vec2 vS;
uniform vec4 uWin; uniform float uSeed; uniform int uN;
uniform vec4 uC[${MAX}]; uniform vec4 uX[${MAX}]; uniform vec4 uY[${MAX}]; uniform vec4 uZ[${MAX}];
${NOISE}
/* uC: Mitte + Durchlass, uX/uY/uZ: Achsen + halbe Kantenlängen. uY.w<0: Ellipsoid */
float blocked(vec3 P,vec3 D,float far){
  float vis=1.;
  for(int i=0;i<${MAX};i++){ if(i>=uN) break;
    vec3 o=P-uC[i].xyz; vec3 ro=vec3(dot(o,uX[i].xyz),dot(o,uY[i].xyz),dot(o,uZ[i].xyz)); vec3 rd=vec3(dot(D,uX[i].xyz),dot(D,uY[i].xyz),dot(D,uZ[i].xyz));
    vec3 h=vec3(uX[i].w,abs(uY[i].w),uZ[i].w); bool hit;
    if(uY[i].w<0.){ vec3 a=ro/h,b=rd/h; float B=dot(a,b),A=dot(b,b),C=dot(a,a)-1.; float q=B*B-A*C; hit=q>0.&&(-B+sqrt(max(q,0.)))>0.&&(-B-sqrt(max(q,0.)))/A<far; }
    else { vec3 inv=1./(rd+sign(rd+1e-7)*1e-6); vec3 a=(-h-ro)*inv,b=(h-ro)*inv; vec3 lo=min(a,b),hi=max(a,b); float t0=max(max(lo.x,lo.y),lo.z),t1=min(min(hi.x,hi.y),hi.z); hit=t1>max(t0,0.)&&t0<far; }
    if(hit) vis*=uC[i].w;
    if(vis<.01) return 0.;
  }
  return vis;
}
void main(){
  vec3 P=vec3((vS.x-.5)*${TABLE.halfWidth.toFixed(2)},.0006,mix(${TABLE.back.toFixed(2)},${TABLE.front.toFixed(2)},vS.y));
  vec3 vis=vec3(0.); float ao=0.; vec2 r=hash2(gl_FragCoord.xy+uSeed*vec2(17.13,9.71));
  const int N=5;
  for(int c=0;c<3;c++){ float s=0.;
    for(int i=0;i<N;i++){ vec2 u=fract(r+vec2(float(i)*.754877+float(c)*.31,float(i)*.569840+float(c)*.17));
      vec3 q=vec3(mix(uWin.x,uWin.z,(float(c)+u.x)/3.),mix(uWin.y,uWin.w,u.y),${WINDOW_Z.toFixed(2)})-P; float l=length(q); s+=blocked(P,q/l,l); }
    vis[c]=s/float(N); }
  for(int i=0;i<8;i++){ vec2 u=fract(r.yx+vec2(float(i)*.754877,float(i)*.569840)); float a=u.x*6.28318, z=sqrt(1.-u.y), k=sqrt(u.y); ao+=blocked(P,vec3(cos(a)*k,z,sin(a)*k),.6); }
  gl_FragColor=vec4(vis,ao/8.);
}`;

export interface Occluder {
  /** Weltmatrix-Anteile: Mitte, halbe Kantenlängen, Drehung (YXZ). */
  c: [number, number, number];
  h: [number, number, number];
  pitch?: number;
  yaw?: number;
  /** 0 = dicht … 1 = lichtdurchlässig */
  pass?: number;
  round?: boolean;
}

export class TableShade {
  readonly target: THREE.WebGLRenderTarget;
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private frame = 0;
  private last = '';

  constructor(size = 768) {
    this.target = new THREE.WebGLRenderTarget(size, Math.round(size * 0.44), { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
    const arr = () => ({ value: Array.from({ length: MAX }, () => new THREE.Vector4(0, 0, 0, 0)) });
    this.mat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vS; void main(){ vS=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: { uWin: { value: new THREE.Vector4() }, uSeed: { value: 0 }, uN: { value: 0 }, uC: arr(), uX: arr(), uY: arr(), uZ: arr() },
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.ConstantAlphaFactor,
      blendDst: THREE.OneMinusConstantAlphaFactor,
      blendAlpha: 1,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** Zeichnet nur, wenn sich etwas bewegt hat oder das Bild noch nicht ausreichend verfeinert ist. */
  update(gl: THREE.WebGLRenderer, win: THREE.Vector4, items: Occluder[]): void {
    const key = items.map((o) => `${o.c.map((v) => v.toFixed(4))}${(o.pitch ?? 0).toFixed(3)}${(o.yaw ?? 0).toFixed(3)}`).join('|') + win.toArray().map((v) => v.toFixed(3));
    if (key !== this.last) {
      this.last = key;
      this.frame = 0;
      this.load(items, win);
    }
    if (this.frame >= PASSES) return;
    const u = this.mat.uniforms;
    // Bei Bewegung bleibt etwas vom letzten Bild stehen, das glättet das Rauschen
    const k = this.frame === 0 && this.warm ? 0.45 : 1 / (this.frame + 1);
    this.warm = true;
    this.mat.blendAlpha = k;
    u.uSeed!.value = (u.uSeed!.value + 1) % 997;
    const old = gl.getRenderTarget();
    const auto = gl.autoClear;
    gl.autoClear = false;
    gl.setRenderTarget(this.target);
    gl.render(this.scene, this.camera);
    gl.setRenderTarget(old);
    gl.autoClear = auto;
    this.frame++;
  }
  private warm = false;

  private load(items: Occluder[], win: THREE.Vector4): void {
    const u = this.mat.uniforms;
    (u.uWin!.value as THREE.Vector4).copy(win);
    u.uN!.value = Math.min(MAX, items.length);
    const m = new THREE.Matrix4();
    const e = new THREE.Euler(0, 0, 0, 'YXZ');
    items.slice(0, MAX).forEach((o, i) => {
      m.makeRotationFromEuler(e.set(o.pitch ?? 0, o.yaw ?? 0, 0, 'YXZ'));
      const a = m.elements;
      (u.uC!.value as THREE.Vector4[])[i]!.set(...o.c, o.pass ?? 0);
      (u.uX!.value as THREE.Vector4[])[i]!.set(a[0]!, a[1]!, a[2]!, o.h[0]);
      (u.uY!.value as THREE.Vector4[])[i]!.set(a[4]!, a[5]!, a[6]!, o.round ? -o.h[1] : o.h[1]);
      (u.uZ!.value as THREE.Vector4[])[i]!.set(a[8]!, a[9]!, a[10]!, o.h[2]);
    });
  }

  dispose(): void {
    this.target.dispose();
    this.mat.dispose();
  }
}
