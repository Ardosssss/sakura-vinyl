/** GLSL der Aussenwelt. Alle Koordinaten `vT` sind Tangens-Koordinaten der Raumkamera (Abstand 1). */

export const NOISE = /* glsl */ `
float hash1(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
vec2 hash2(vec2 p){ vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973)); q+=dot(q,q.yzx+33.33); return fract((q.xx+q.yz)*q.zy); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash1(i),hash1(i+vec2(1,0)),f.x),mix(hash1(i+vec2(0,1)),hash1(i+vec2(1,1)),f.x),f.y); }
float fbm3(vec2 p){ return vnoise(p)*.57+vnoise(p*2.03+17.1)*.29+vnoise(p*4.1+31.7)*.14; }
`;

export const QUAD_VERT = /* glsl */ `
uniform vec4 uRegion; // links, unten, rechts, oben
varying vec2 vT; varying vec2 vS;
void main(){ vS=position.xy*.5+.5; vT=mix(uRegion.xy,uRegion.zw,vS); gl_Position=vec4(position.xy,1.,1.); }
`;

const PLATE_COMMON = /* glsl */ `
precision highp float;
varying vec2 vT; varying vec2 vS;
uniform sampler2D tSky,tMorning,tNoon,tSunset,tMoon,tLantern,tData;
uniform vec4 uPlate; // halbe Breite, unten, oben, Tiefenskala
uniform vec3 cSky,cMorning,cNoon,cSunset,cMoon,cFog;
uniform float cLantern,uFog,uMist,uTime,uWind,uGust,uExposure,uSat,uWet;
${NOISE}
vec3 dec(vec3 c){ return pow(c,vec3(2.2)); }
vec2 plateUv(vec2 t){ return vec2((t.x+uPlate.x)/(2.*uPlate.x), 1.-(t.y-uPlate.y)/(uPlate.z-uPlate.y)); }
float depthOf(float d){ return -uPlate.w*log(max(1.-d,.0008)); }

/* Äste und Blätter: Verschiebung in Metern, geteilt durch die Entfernung */
vec2 sway(vec2 t, vec4 data){
  float d=max(depthOf(data.r),3.);
  vec2 p=vec2(t.x*d,t.y*d);
  float g=.35+uGust*(.4+.9*vnoise(vec2(p.x*.10-uTime*.45, uTime*.07)));
  float a=vnoise(vec2(p.x*.55-uTime*.50, p.y*.5+uTime*.10))-.5;
  float b=vnoise(vec2(p.y*.55+7.-uTime*.36, p.x*.5+uTime*.16))-.5;
  float f=sin(uTime*4.6+p.x*5.1+p.y*3.7)*.10+sin(uTime*7.3-p.x*8.3+p.y*6.1)*.05;
  return vec2(a+f, b*.55+f*.6)*g*uWind*data.g*.15/d;
}
`;

export const BG_FRAG = /* glsl */ `
${PLATE_COMMON}
uniform sampler2D sMorning,sNoon,sSunset,sOvercast;
uniform vec4 wSky, kSky; // Gewichte und Skalen: Morgen, Mittag, Abend, bedeckt
uniform float uNight,uSkyGain,uStars,uClouds,uCloudTime,uRain; uniform vec3 uSkyLow,uSkyHigh;

vec3 strip(sampler2D s, vec2 uv, float k){
  float P=uCloudTime/110.; float a=fract(P), b=fract(P+.5);
  vec2 f=vec2(.030+.010*sin(uv.y*9.+uv.x*4.), .0035*sin(uv.x*23.))*uClouds;
  vec3 A=dec(texture2D(s,uv-f*(a-.5)).rgb), B=dec(texture2D(s,uv-f*(b-.5)).rgb);
  return mix(A,B,abs(2.*a-1.))*k;
}
/* Mittlere Himmelsfarbe knapp über dem Horizont: Ihr nähern sich ferne Berge an */
vec3 skyBase(float x){
  vec2 uv=vec2((degrees(atan(x))+67.5)/135.,.80); vec3 c=vec3(0.);
  if(wSky.x>.003) c+=dec(textureLod(sMorning,uv,6.).rgb)*kSky.x*wSky.x*vec3(1.06,.98,.93);
  if(wSky.y>.003) c+=dec(textureLod(sNoon,uv,6.).rgb)*kSky.y*wSky.y;
  if(wSky.z>.003) c+=dec(textureLod(sSunset,uv,6.).rgb)*kSky.z*wSky.z*vec3(1.12,.95,.86);
  if(wSky.w>.003) c+=dec(textureLod(sOvercast,uv,6.).rgb)*kSky.w*wSky.w;
  return (c*uSkyGain+vec3(.030,.046,.092)*uNight)*uSkyLow;
}
vec3 skyAt(vec2 t){
  float az=atan(t.x), el=atan(t.y*cos(az));
  vec2 uv=vec2((degrees(az)+67.5)/135.,(30.75-degrees(el))/33.75);
  uv.y=clamp(uv.y,.01,.985);
  vec3 c=vec3(0.);
  if(wSky.x>.003) c+=strip(sMorning,uv,kSky.x)*wSky.x*vec3(1.06,.98,.93);
  if(wSky.y>.003) c+=strip(sNoon,uv,kSky.y)*wSky.y;
  if(wSky.z>.003) c+=strip(sSunset,uv,kSky.z)*wSky.z*vec3(1.12,.95,.86);
  vec3 cloud=vec3(0.);
  if(wSky.w>.003||uNight>.003) cloud=strip(sOvercast,uv,kSky.w);
  c+=cloud*wSky.w;
  c*=uSkyGain*mix(uSkyLow,uSkyHigh,smoothstep(1.,24.,degrees(el)));
  if(uNight>.003){
    float h=clamp(degrees(el)/26.,0.,1.);
    vec3 n=mix(vec3(.030,.046,.092),vec3(.0062,.0115,.034),pow(h,.7));
    vec2 q=vec2(degrees(az),degrees(el))*vec2(2.3);
    float cl=smoothstep(.55,1.15,dot(cloud,vec3(.33)))*.75;
    // Mond mit weichem Hof, tief über dem Garten rechts
    vec2 md=vec2(az,el)-vec2(.505,.298); float r=length(md);
    float disc=1.-smoothstep(.0128,.0139,r);
    float maria=.80+.32*fbm3(md*160.+4.);
    vec3 moon=vec3(1.0,.95,.82)*(disc*2.1*maria+.075*exp(-r*r/.0032)+.030*exp(-r/.13));
    // Sterne: unregelmässig verteilt, unterschiedlich hell, leicht funkelnd
    for(int i=0;i<2;i++){
      float s=i==0?1.:2.3; vec2 g=q*s, id=floor(g); vec2 o=hash2(id+float(i)*57.);
      float m=hash1(id*1.7+float(i)*11.); float keep=step(.70,m);
      float d=length(fract(g)-(.15+.7*o));
      // pow() mit negativer Basis ist undefiniert und ergäbe je nach Treiber schwarze Flecken
      float tw=.75+.25*sin(uTime*(1.2+3.*o.x)+o.y*40.);
      n+=mix(vec3(.72,.82,1.),vec3(1.,.88,.72),o.y)*keep*tw*uStars*(1.-disc)*(.05+.95*pow(max(m-.70,0.)/.30,7.))*exp(-d*d*(i==0?420.:260.))*(i==0?1.5:.55)*smoothstep(.0,.35,h);
    }
    n=mix(n*(1.-cl*.6),vec3(.050,.063,.098)*(.35+.65*h),cl*.55);
    c+=(n+moon*mix(1.,.25,cl)*step(.001,uStars))*uNight;
  }
  return c;
}
/* Wellenhöhe auf dem Teich in Weltkoordinaten */
vec2 ring(vec2 p, float cell, float per, float amp){
  vec2 id=floor(p/cell), s=vec2(0.);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 c=id+vec2(x,y); float h=hash1(c+3.7); float T=uTime/per+h*7.; float k=floor(T), a=fract(T);
    vec2 o=(c+.2+.6*hash2(c+k*13.1))*cell; vec2 v=p-o; float r=length(v)+1e-3;
    float w=r-a*cell*.95; float e=exp(-w*w*90./(cell*cell))*(1.-a)*(1.-a)*step(.35,hash1(c+k*5.3));
    s+=v/r*sin(w*46./cell)*e;
  }
  return s*amp;
}
void main(){
  vec2 uv=plateUv(vT);
  vec4 m=textureLod(tData,uv,2.5);
  vec2 off=sway(vT,m);
  vec2 p=vT; float water=texture2D(tData,uv).b;
  vec3 glint=vec3(0.);
  if(water>.02){
    float D=2.86/max(-vT.y,.03); vec2 w=vec2(vT.x*D,D);
    float t=uTime;
    vec2 n=vec2(vnoise(w*vec2(1.5,2.6)+vec2(t*.21,-t*.16)),vnoise(w*vec2(1.7,2.2)+vec2(-t*.17,t*.2)+9.))-.5;
    n+=.5*(vec2(vnoise(w*4.3+vec2(-t*.5,t*.3)),vnoise(w*4.7+vec2(t*.4,t*.45)+5.))-.5);
    n*=.45+.75*uGust;
    n+=ring(w,3.4,9.,.34);
    if(uRain>.01) n+=(ring(w,.55,.9,.9)+ring(w+3.1,.38,.7,.7))*min(1.,uRain*1.6);
    off+=n*vec2(.0036,.0085)*water;
    glint=vec3(max(0.,n.y+n.x*.4))*.9*water;
  }
  // Nur verschieben, wo auch das Ziel beweglich ist, damit feste Kanten nicht zittern
  uv=plateUv(p+off);
  vec4 sk=texture2D(tSky,uv); float a=sk.a;
  vec4 data=texture2D(tData,uv);
  float d=depthOf(data.r);
  vec2 wp=vec2(vT.x*d,d);
  float shade=1.-.42*uClouds*smoothstep(.42,.68,fbm3(wp*.022+vec2(uCloudTime*.018,uCloudTime*.006)))*(wSky.x+wSky.y+wSky.z);
  vec3 c=dec(sk.rgb)*cSky;
  vec3 sun=vec3(0.);
  if(cMorning.r>.002) sun+=dec(texture2D(tMorning,uv).rgb)*cMorning;
  if(cNoon.r>.002) sun+=dec(texture2D(tNoon,uv).rgb)*cNoon;
  if(cSunset.r>.002) sun+=dec(texture2D(tSunset,uv).rgb)*cSunset;
  if(cMoon.r>.0005) sun+=dec(texture2D(tMoon,uv).rgb)*cMoon;
  c+=sun*shade;
  c+=glint*(cSky*.10+(cMorning+cSunset)*.018+cMoon*.35);
  if(uWet>.01){ float g=smoothstep(.0,-.10,vT.y)*(1.-water)*uWet; c*=1.-.32*g; }
  if(cLantern>.002){
    float fl=1.+.09*(vnoise(vec2(uTime*2.7,floor(vT.x*9.)*7.))-.5)+.05*sin(uTime*11.+floor(vT.x*9.)*4.);
    vec3 la=dec(texture2D(tLantern,uv).rgb)*cLantern*fl*vec3(1.,.98,.62);
    // Helle Papierfenster weich begrenzen, damit sie bernsteinfarben bleiben statt auszubleichen
    float lm=max(la.r,.0001); c+=la*(lm>.55?.55+(lm-.55)/(1.+(lm-.55)*.8):lm)/lm;
  }
  // Luftperspektive: Fernes nimmt Himmelsfarbe an, Bodennebel zieht in Schwaden
  float fog=1.-exp(-max(d-22.,0.)/1900.*uFog-max(d-9.,0.)/900.*max(uFog-1.6,0.)*.9);
  float z=vT.y*d;
  float bank=smoothstep(.36,.78,fbm3(vec2(wp.x*.045-uTime*.020,d*.030+uTime*.007))+.16*vnoise(wp*.21+uTime*.04));
  float mist=uMist*(1.-exp(-max(d-13.,0.)/62.))*exp(-max(z+1.9,0.)/3.4)*(.18+.82*bank);
  fog=1.-(1.-fog)*exp(-mist);
  vec3 fc=cFog*(1.+.10*vT.y);
  if(d>120.) fc=mix(fc,skyBase(vT.x)*vec3(.66,.72,.80),smoothstep(120.,900.,d)*clamp(1.4-uFog*.12,0.,1.));
  c=c*(1.-fog)+fc*fog*a;
  float over=1.-a;
  if(over>.002){
    vec3 s=skyAt(vT);
    float hz=exp(-max(vT.y+.02,0.)*9.)*clamp(uFog*.16,0.,.95)+clamp((uFog-3.)*.085,0.,.88);
    c+=mix(s,cFog*1.02,clamp(hz,0.,1.))*over;
  }
  float l=dot(c,vec3(.2126,.7152,.0722));
  c=max(mix(vec3(l),c,uSat),0.)*uExposure;
  gl_FragColor=vec4(min(c,vec3(24.)),1.);
}`;

export const FG_FRAG = /* glsl */ `
${PLATE_COMMON}
void main(){
  vec2 uv=plateUv(vT);
  vec4 m=textureLod(tData,uv,3.5);
  // Nahe Zweige: grosse, langsame Bewegung, zur Zweigspitze hin stärker
  float tip=smoothstep(.52,.24,vT.y)*.7+.5;
  vec2 g=vec2(vnoise(vec2(vT.x*1.3-uTime*.24,uTime*.09))-.5,vnoise(vec2(vT.x*1.7+4.,uTime*.21))-.5);
  vec2 q=vec2(vnoise(vT*9.+vec2(-uTime*.8,uTime*.3))-.5,vnoise(vT*9.+vec2(uTime*.5,-uTime*.7)+8.)-.5);
  vec2 off=(g*vec2(.020,.015)*tip+q*.0032*step(.02,m.g))*(.35+uGust)*uWind;
  uv=plateUv(vT+off);
  vec4 sk=texture2D(tSky,uv);
  if(sk.a<.004) discard;
  vec3 c=dec(sk.rgb)*cSky;
  if(cMorning.r>.002) c+=dec(texture2D(tMorning,uv).rgb)*cMorning;
  if(cNoon.r>.002) c+=dec(texture2D(tNoon,uv).rgb)*cNoon;
  if(cSunset.r>.002) c+=dec(texture2D(tSunset,uv).rgb)*cSunset;
  if(cMoon.r>.0005) c+=dec(texture2D(tMoon,uv).rgb)*cMoon;
  c+=vec3(1.,.55,.25)*cLantern*.004;
  float l=dot(c,vec3(.2126,.7152,.0722));
  c=max(mix(vec3(l),c,uSat),0.)*uExposure*(1.-.18*uWet);
  gl_FragColor=vec4(min(c,vec3(24.)),sk.a);
}`;

/** Regenschleier: drei Tiefenebenen schmaler Streifen. */
export const RAIN_FRAG = /* glsl */ `
precision highp float;
varying vec2 vT;
uniform float uTime,uRain,uSlant; uniform vec3 uColor;
${NOISE}
float layer(vec2 t,float s,float v,float seed){
  vec2 p=vec2((t.x+t.y*uSlant)*s, t.y*s*.085);
  float col=floor(p.x); float h=hash1(vec2(col,seed));
  p.y+=uTime*v*(.8+.4*h)+h*31.;
  float id=floor(p.y); float r=hash1(vec2(col*1.3+seed,id));
  vec2 f=vec2(fract(p.x)-.5+(r-.5)*.6,fract(p.y));
  float on=step(1.-.30*uRain-.06,r);
  return on*exp(-f.x*f.x*260.)*smoothstep(0.,.25,f.y)*smoothstep(.62,.25,f.y);
}
void main(){
  float a=layer(vT,70.,1.9,1.)*.30+layer(vT,120.,1.35,2.)*.22+layer(vT,210.,.95,3.)*.15;
  a+=.05*uRain;
  gl_FragColor=vec4(uColor,a*smoothstep(0.,.25,uRain)*.85);
}`;

/** Blütenblätter, Laub und Schnee: eine Instanz je Teilchen, Form und Schattierung im Shader. */
export const FLAKE_VERT = /* glsl */ `
attribute vec4 aPos;  // xyz (Blickraum), Grösse
attribute vec4 aSpin; // Drehwinkel um zwei Achsen, Eigendrehung, Zufall
uniform float uPx; uniform int uKind;
varying vec2 vUv2; varying vec3 vN; varying float vRnd; varying float vSoft; varying float vFade;
void main(){
  float ca=cos(aSpin.x),sa=sin(aSpin.x),cb=cos(aSpin.y),sb=sin(aSpin.y),cc=cos(aSpin.z),sc=sin(aSpin.z);
  vec2 q=mat2(cc,sc,-sc,cc)*position.xy;
  // leicht gewölbtes Blatt
  vec3 v=vec3(q,-.22*dot(position.xy,position.xy));
  mat3 A=mat3(1,0,0, 0,ca,sa, 0,-sa,ca), B=mat3(cb,0,-sb, 0,1,0, sb,0,cb);
  mat3 R=B*A;
  vN=R*normalize(vec3(-q*.5,1.));
  vUv2=position.xy; vRnd=aSpin.w;
  vec4 mv=viewMatrix*vec4(aPos.xyz+(uKind==3?vec3(0.):R*v*aPos.w),1.);
  // Schneeflocken sind rundum gleich: immer zur Kamera gedreht, sonst verschwinden sie hochkant
  if(uKind==3) mv.xy+=q*aPos.w;
  gl_Position=projectionMatrix*mv;
  vSoft=clamp(1.6*uPx*-mv.z/aPos.w,.015,1.2);
  vFade=clamp(aPos.w/(uPx*-mv.z)*.7,0.,1.);
}`;

export const FLAKE_FRAG = /* glsl */ `
precision highp float;
uniform int uKind; uniform vec3 uAmbient,uSun,uSunDir; uniform vec3 uTintA,uTintB; uniform float uOpacity;
varying vec2 vUv2; varying vec3 vN; varying float vRnd; varying float vSoft; varying float vFade;
float petal(vec2 p){ p.y+=.05; float w=.62*sqrt(max(0.,1.-p.y*p.y))*(.62+.38*smoothstep(-1.,.5,p.y)); float d=abs(p.x)-w;
  float notch=.16-length(vec2(p.x*1.4,p.y-1.)); return max(max(d,abs(p.y)-.98),notch); }
float maple(vec2 p){ float r=length(p),a=atan(p.x,p.y); float k=a/.80; float c=abs(fract(k+.5)-.5)*2.;
  float len=mix(.98,.42,smoothstep(0.,3.4,abs(k)))*step(abs(k),3.5); return r-len*mix(1.,.26,pow(c,.62)); }
float leaf(vec2 p){ return abs(p.x)-.34*(1.-p.y*p.y)*(1.-.25*p.y); }
void main(){
  float s=uKind==0?petal(vUv2):uKind==1?maple(vUv2):uKind==2?max(leaf(vUv2),abs(vUv2.y)-1.):length(vUv2)-.55;
  float soft=uKind==3?.55:vSoft;
  float a=(1.-smoothstep(-soft*.5,soft*.5,s))*vFade*uOpacity;
  if(a<.01) discard;
  vec3 N=normalize(vN); if(!gl_FrontFacing) N=-N;
  vec3 base=mix(uTintA,uTintB,fract(vRnd*7.3));
  if(uKind==0) base=mix(base,uTintB*vec3(.80,.34,.46),smoothstep(.1,-1.05,vUv2.y)*.55);
  if(uKind==1) base*=.82+.18*smoothstep(.0,.05,abs(fract(atan(vUv2.x,vUv2.y)/.80+.5)-.5));
  float d=dot(N,uSunDir);
  // Durchscheinendes Licht: dünne Blätter leuchten auch von der Rückseite
  vec3 c=base*(uAmbient*(.75+.25*N.y)+uSun*(max(d,0.)*.75+max(-d,0.)*.45+.06));
  if(uKind==3) c=uAmbient*(1.35+.35*vRnd)+uSun*.4;
  gl_FragColor=vec4(c,a);
}`;

/** Glühwürmchen und Vögel. */
export const GLOW_VERT = /* glsl */ `
attribute vec4 aPos; uniform float uPx;
varying vec2 vQ; varying float vA;
void main(){ vQ=position.xy; vA=aPos.w; vec4 mv=viewMatrix*vec4(aPos.xyz,1.); float s=max(.085,uPx*5.*-mv.z); mv.xy+=position.xy*s; gl_Position=projectionMatrix*mv; }`;
export const GLOW_FRAG = /* glsl */ `
precision highp float; varying vec2 vQ; varying float vA;
void main(){ float r=dot(vQ,vQ); float g=exp(-r*26.)*1.9+exp(-r*5.)*.20; g*=smoothstep(1.,.5,r); gl_FragColor=vec4(vec3(.80,1.,.28)*g*vA*1.7,1.); }`;

export const BIRD_VERT = /* glsl */ `
attribute vec4 aPos; attribute vec2 aFlap; varying float vE;
void main(){ vec3 v=position; float f=sin(aFlap.x); float w=abs(v.x);
  v.y+=w*f*.55-w*w*.20*(1.-f); v.x*=1.-.18*abs(f); vE=w; v.x*=aFlap.y; v*=aPos.w;
  gl_Position=projectionMatrix*viewMatrix*vec4(aPos.xyz+v,1.); }`;
export const BIRD_FRAG = /* glsl */ `
precision highp float; uniform vec3 uColor; varying float vE; void main(){ gl_FragColor=vec4(uColor*(1.+.25*vE),.92); }`;

/** Endgültiges Bild im Fenster: Glas mit Regentropfen, Beschlag und feiner Spiegelung des Raums. */
export const GLASS_FRAG = /* glsl */ `
precision highp float;
varying vec2 vT; varying vec2 vW; // vW: Meter auf der Scheibe
uniform sampler2D uLand,uPrev; uniform vec4 uRegion; uniform float uDrops,uTime,uPrevMix,uFogged; uniform vec3 uReflect;
uniform vec4 uGlow; uniform vec3 uGlowColor; // Spiegelung der Lampe in der Scheibe: xy = Ort, z = Radius
${NOISE}
/* Ruhende Tropfen: wachsen, bleiben hängen, verschwinden. xy = Brechung, z = Maske */
vec3 beads(vec2 p,float size,float seed){
  vec2 g=p/size,id=floor(g); vec3 o=vec3(0.);
  vec2 h=hash2(id+seed); float life=8.+18.*hash1(id*1.9+seed); float T=uTime/life+h.x*9.; float k=floor(T),a=fract(T);
  vec2 c=.25+.5*hash2(id+k*3.3+seed*2.); float r=(.10+.26*hash1(id+k*7.1+seed))*smoothstep(0.,.12,a)*smoothstep(1.,.86,a);
  float on=step(1.-uDrops*.78,hash1(id*2.3+k+seed));
  vec2 d=fract(g)-c; d.x+=.05*sin(d.y*9.+h.y*20.); d.y*=.86; float q=length(d)/max(r,1e-3);
  if(q<1.&&on>.5){ float m=smoothstep(1.,.82,q); o=vec3(d/r*(.35+.65*q*q),m); }
  return o;
}
/* Laufende Tropfen mit Spur */
vec4 runs(vec2 p,float w,float seed){
  float col=floor(p.x/w); float h=hash1(vec2(col,seed)); float per=5.+9.*h; float T=uTime/per+h*13.; float k=floor(T),a=fract(T);
  float on=step(1.-uDrops*.62,hash1(vec2(col*1.7+seed,k)));
  float x0=(col+.25+.5*hash1(vec2(col+seed,k*1.9)))*w;
  float y=p.y; float x=x0+w*.16*sin(y*21.+h*30.)+w*.07*sin(y*53.+k);
  // ruckartiges Laufen: der Tropfen verharrt und rutscht weiter
  float s=a+.055*sin(a*31.+h*9.)+.028*sin(a*67.); float head=1.55-1.75*clamp(s,0.,1.);
  float r=w*(.085+.05*h); vec2 d=vec2(p.x-x,(y-head)*(y>head?.55:1.05)); float q=length(d)/r;
  vec4 o=vec4(0.); if(on<.5) return o;
  if(q<1.) o=vec4(d/r*(.4+.6*q*q),smoothstep(1.,.8,q),0.);
  float tr=smoothstep(r*.62,r*.30,abs(p.x-x))*step(head,y)*smoothstep(.62,.0,y-head);
  o.w=tr;
  // kleine Restperlen in der Spur
  vec2 g=vec2((p.x-x)/r, fract(y/(r*3.4))-.5); float b=length(vec2(g.x*1.5,g.y*3.1)); float bb=smoothstep(.55,.34,b)*step(head+r*2.,y)*smoothstep(.5,.0,y-head)*step(.42,hash1(vec2(floor(y/(r*3.4)),col+k)));
  if(bb>o.z){ o.xy=vec2(g.x*1.5,g.y*3.1)*1.1; o.z=bb; }
  return o;
}
vec3 land(vec2 t,float lod){ vec2 uv=(t-uRegion.xy)/(uRegion.zw-uRegion.xy); vec3 c=textureLod(uLand,uv,lod).rgb; if(uPrevMix>.002) c=mix(c,textureLod(uPrev,uv,0.).rgb,uPrevMix); return c; }
void main(){
  vec3 c;
  if(uDrops>.01){
    vec3 b=beads(vW,.030,1.); vec3 b2=beads(vW+7.3,.017,4.); vec4 r1=runs(vW,.105,2.); vec4 r2=runs(vW+3.,.067,8.);
    vec3 m=b2.z>b.z?b2:b; if(r1.z>.02) m=r1.xyz; if(r2.z>.02) m=r2.xyz;
    float clear=max(max(r1.w,r2.w),m.z);
    float lod=mix(uFogged*3.1,0.,clear);
    c=land(vT-m.xy*.085*smoothstep(0.,.4,m.z),mix(lod,1.2,m.z));
    // Tropfen: Rand dunkel, oben Schatten, unten Lichtpunkt
    float e=dot(m.xy,m.xy); c*=1.-.42*m.z*smoothstep(.35,1.,e);
    c+=m.z*land(vec2(vT.x,.30),5.)*(.10*smoothstep(.25,.9,-m.y)+.55*smoothstep(.16,.05,length(m.xy-vec2(-.30,.42))));
    c=mix(c,land(vT,6.),uFogged*.16*(1.-clear));
  } else c=land(vT,0.);
  c+=uReflect*(.018+.02*smoothstep(.2,-.3,vT.y));
  if(uGlow.w>.001){ // Spiegelbild der Lampe: weich, mit angedeutetem Gitter
    vec2 q=(vW-uGlow.xy)/uGlow.z; q.y*=.60; vec2 a=abs(q); float g=smoothstep(1.12,.72,a.x)*smoothstep(1.12,.80,a.y);
    float bars=smoothstep(.02,.13,abs(fract(q.x*1.5+.5)-.5))*smoothstep(.015,.09,abs(fract(q.y*1.5)-.5)*.9);
    c+=uGlowColor*uGlow.w*(g*(.35+.65*bars)*(.55+.45*exp(-dot(q,q)*1.2))*.011+.0035*exp(-dot(q,q)*.30)); }
  gl_FragColor=vec4(c,1.);
}`;
export const GLASS_VERT = /* glsl */ `
varying vec2 vT; varying vec2 vW; uniform vec3 uEye;
void main(){ vec4 w=modelMatrix*vec4(position,1.); vW=w.xy; vT=(w.xy-uEye.xy)/(uEye.z-w.z); gl_Position=projectionMatrix*viewMatrix*w; }`;
