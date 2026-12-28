import { BlendFunction, BloomEffect, Effect, EffectAttribute, EffectComposer, EffectPass, RenderPass } from 'postprocessing';
import * as THREE from 'three';
import type { Profile } from './quality';

/**
 * Abschluss des Bildes: neutrale Tonwertkurve (Coverfarben bleiben erhalten), leichte
 * Unschärfe unmittelbar vor der Kamera, zarte Vignette, Lichtstrahlen und Dithering.
 */
const GRADE = /* glsl */ `
uniform float uNear,uTime,uVignette,uBeam; uniform vec3 uBeamColor; uniform vec4 uBeamGeo; // Fensterunterkante, Richtung xy, Tischlinie
float n21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vn(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(n21(i),n21(i+vec2(1,0)),f.x),mix(n21(i+vec2(0,1)),n21(i+vec2(1,1)),f.x),f.y); }
/* Khronos PBR Neutral: unterhalb von 0.76 farbtreu, darüber weiche Kompression */
vec3 neutral(vec3 c){
  const float s=.8-.04, d=.15; float x=min(c.r,min(c.g,c.b)); float o=x<.08?x-6.25*x*x:.04; c-=o;
  float p=max(c.r,max(c.g,c.b)); if(p<s) return c;
  float k=1.-s; float np=1.-k*k/(p+k-s); c*=np/p; float g=1.-1./(d*(p-np)+1.); return mix(c,vec3(np),g);
}
void mainImage(const in vec4 inputColor,const in vec2 uv,const in float depth,out vec4 outputColor){
  vec3 c=inputColor.rgb;
  if(uNear>0.&&uv.y<.34){
    float z=-getViewZ(depth); float r=uNear*smoothstep(1.12,.80,z)*5.5*resolution.y/1600.;
    if(r>.4){ vec3 s=texture2D(inputBuffer,uv).rgb; float w=1.; float a0=n21(uv*resolution)*6.283;
      for(int i=0;i<10;i++){ float a=a0+float(i)*2.39996, q=sqrt((float(i)+.5)/10.)*r; s+=texture2D(inputBuffer,uv+vec2(cos(a),sin(a))*q*texelSize).rgb; w+=1.; }
      // inputBuffer enthält das Leuchten noch nicht: Differenz erhalten
      c=max(s/w+inputColor.rgb-texture2D(inputBuffer,uv).rgb,0.); }
  }
  if(uBeam>.002){
    // Schräg einfallendes Licht mit schwebendem Staub, nur im Raum vor dem Fenster
    vec2 p=(uv-vec2(.5,uBeamGeo.x))*vec2(resolution.x/resolution.y,1.);
    float u=p.x*uBeamGeo.z-p.y*uBeamGeo.y, v=p.x*uBeamGeo.y+p.y*uBeamGeo.z;
    float ray=.45*vn(vec2(u*4.3+uTime*.012,uTime*.03))+.35*vn(vec2(u*9.7-uTime*.02,3.+uTime*.05))+.2*vn(vec2(u*21.,uTime*.04));
    float fall=smoothstep(.62,-.08,uv.y-uBeamGeo.x)*smoothstep(-.75,.10,uv.y-uBeamGeo.x);
    c+=uBeamColor*uBeam*fall*pow(ray,2.6)*.34;
  }
  vec2 q=uv-.5; c*=1.-uVignette*smoothstep(.18,.78,dot(q,q)*1.7);
  c=neutral(max(c,0.));
  // sanfte S-Kurve in den Tiefen
  c=mix(c,c*c*(3.-2.*c),.10);
  c+=(n21(uv*resolution+fract(uTime)*61.)-.5)/255.;
  outputColor=vec4(c,1.);
}`;

export class GradeEffect extends Effect {
  constructor() {
    super('Grade', GRADE, {
      blendFunction: BlendFunction.SRC,
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, THREE.Uniform>([
        ['uNear', new THREE.Uniform(1)],
        ['uTime', new THREE.Uniform(0)],
        ['uVignette', new THREE.Uniform(0.2)],
        ['uBeam', new THREE.Uniform(0)],
        ['uBeamColor', new THREE.Uniform(new THREE.Vector3(1, 0.8, 0.6))],
        ['uBeamGeo', new THREE.Uniform(new THREE.Vector4(0.33, 0.5, 0.86, 0))],
      ]),
    });
  }
  set(k: string, v: number): void {
    this.uniforms.get(k)!.value = v;
  }
}

export class Post {
  readonly composer: EffectComposer;
  readonly grade = new GradeEffect();
  readonly bloom = new BloomEffect({ intensity: 0.55, luminanceThreshold: 0.92, luminanceSmoothing: 0.35, mipmapBlur: true, radius: 0.72 });

  constructor(gl: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.composer = new EffectComposer(gl, { frameBufferType: THREE.HalfFloatType, multisampling: 0, stencilBuffer: false });
    this.composer.autoRenderToScreen = true;
    this.composer.addPass(new RenderPass(scene, camera));
    // Ein gemeinsamer Durchgang spart ein zweites, mehrfach abgetastetes Vollbild samt Speicher
    this.composer.addPass(new EffectPass(camera, this.bloom, this.grade));
    this.bloom.luminancePass.resolution.scale = 0.5;
  }

  profile(p: Profile, gl: THREE.WebGLRenderer): void {
    this.composer.multisampling = Math.min(p.msaa, gl.capabilities.maxSamples);
    this.grade.set('uNear', p.nearBlur ? 1 : 0);
  }

  dispose(): void {
    this.composer.dispose();
  }
}
