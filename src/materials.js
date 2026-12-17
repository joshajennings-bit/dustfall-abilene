import * as THREE from 'three';
import { NOISE, SKYFN, FOGFN, BUMPFN, SEG_VERT_PARS, SEG_VERT, SEG_FRAG_PARS, GROUND_FRAG_PARS } from './glsl.js';
import { G } from './ctx.js';

export const SUN_DIR = new THREE.Vector3(-0.72, 0.52, 0.46).normalize(); // late-afternoon sun in the WSW, high enough to reach across a street
export const HAZE = new THREE.Color().setRGB(0.98, 0.80, 0.58, THREE.SRGBColorSpace);
export const FOG_DENSITY = 0.00082;

export const shared = {
  uTime: { value: 0 },
  uSunDir: { value: SUN_DIR },
  uHaze: { value: HAZE },
  uFogColor: { value: HAZE },
  uFogDensity: { value: FOG_DENSITY },
};

function injectSurface(shader, pars, call, opts = {}) {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + NOISE + BUMPFN + pars)
    .replace('#include <map_fragment>', call + '\n diffuseColor.rgb = sAlbedo;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
    .replace(
      '#include <normal_fragment_maps>',
      '#include <normal_fragment_maps>\n normal = perturbBump(-vViewPosition, normal, vec2(dFdx(sBump), dFdy(sBump)), faceDirection);'
    );
  if (opts.emissive) {
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += sEmis;')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= sAO; reflectedLight.directDiffuse *= mix(1.0, sAO, 0.6);');
  }
}

// ---- unified destructible segment material ----------------------------------------------------
export function makeSegMaterial(signTex) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uSignTex = { value: signTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + SEG_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SEG_VERT);
    injectSurface(shader, SEG_FRAG_PARS, 'segSurface();', { emissive: true });
  };
  mat.customProgramCacheKey = () => 'seg';
  return mat;
}

// ---- ground ------------------------------------------------------------------------------------
export function makeGroundMaterial(maskTex, ext) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMask = { value: maskTex };
    shader.uniforms.uExt = { value: ext };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n varying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    injectSurface(shader, GROUND_FRAG_PARS, 'groundSurface();');
  };
  mat.customProgramCacheKey = () => 'ground';
  return mat;
}

// ---- sky dome ----------------------------------------------------------------------------------
export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSunDir: shared.uSunDir, uHaze: shared.uHaze, uTime: shared.uTime },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.0); gl_Position=p.xyww; }`,
    fragmentShader:
      NOISE + SKYFN + /* glsl */ `
      uniform float uTime; varying vec3 vDir;
      void main(){
        vec3 d=normalize(vDir);
        vec3 c=skyCol(d);
        float sd=max(dot(d,uSunDir),0.);
        // high cirrus streaks catching the low sun
        if(d.y>0.01){
          vec2 q=d.xz/(d.y+0.12);
          vec2 w=q*vec2(1.7,2.3)+vec2(uTime*0.004,3.0);
          w+=0.55*vec2(fbm(w*1.6+5.),fbm(w*1.6+11.))-0.27;
          float base=fbm(w);
          float det=fbm(w*4.1+7.);
          float cov=base+0.20*(det-0.5);
          float cl=smoothstep(0.56,0.72,cov)*smoothstep(0.02,0.18,d.y);
          float thick=smoothstep(0.62,0.86,cov);
          vec3 lit=mix(S3(1.0,0.91,0.78),S3(1.0,0.68,0.42),pow(sd,2.0));
          vec3 under=mix(S3(0.70,0.66,0.70),S3(0.86,0.58,0.44),pow(sd,2.0));
          c=mix(c,mix(lit,under,thick*0.65),cl*0.72);
        }
        c+=vec3(1.0,0.90,0.72)*smoothstep(0.99935,0.9998,sd)*26.0;
        gl_FragColor=vec4(c,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;   // after every opaque object, so the sky is only shaded where nothing covers it
  return mesh;
}

// ---- window glass (instanced quads sitting in the wall recess) -----------------------------------
// Each pane shows a room behind it (interior mapping: the view ray is intersected with a box in the pane's own
// frame, so the room has parallax), reflects the sky and the block opposite, and is shaded by the window recess.
export function makeGlassMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSunDir: shared.uSunDir, uHaze: shared.uHaze, uFogColor: shared.uFogColor, uFogDensity: shared.uFogDensity, uTime: shared.uTime },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aG; // width, height, type, seed (+1 when the pane gets direct sun)
      varying vec2 vUv; varying vec3 vWN; varying vec3 vWT; varying vec3 vWP; flat varying vec4 vG; flat varying float vFac;   // per pane: must not pick up interpolation noise, the hashes amplify it
      void main(){
        vUv=uv; vG=aG;
        vec4 wp=instanceMatrix*vec4(position,1.0);
        vWP=wp.xyz; vWN=normalize(mat3(instanceMatrix)*vec3(0.,0.,1.)); vWT=normalize(mat3(instanceMatrix)*vec3(1.,0.,0.));
        // one value per facade plane: every pane of a wall shares its sash colour
        vFac=fract(sin(floor(dot(instanceMatrix[3].xyz,vWN)*0.5+0.25)*12.9898+vWN.x*37.7+vWN.z*17.3)*43758.5453);
        gl_Position=projectionMatrix*viewMatrix*wp;
      }`,
    fragmentShader:
      NOISE + SKYFN + FOGFN + /* glsl */ `
      varying vec2 vUv; varying vec3 vWN; varying vec3 vWT; varying vec3 vWP; flat varying vec4 vG; flat varying float vFac;   // per pane: must not pick up interpolation noise, the hashes amplify it
      const vec3 SUNC=vec3(1.0,0.80,0.58)*1.65;      // sunlit surface: albedo * SUNC
      const vec3 SKYC=vec3(0.80,0.85,0.96);
      float BAR(float d,float w,float px){ float we=max(w,px*0.65); return (1.-smoothstep(we-px*0.5,we+px*0.5,d))*clamp(w/we,0.45,1.); }
      float inRect(vec2 q,vec2 a,vec2 b){ vec2 e=min(q-a,b-q); return smoothstep(-0.02,0.03,min(e.x,e.y)); }
      // what a pane reflects: sky, a skyline of blocks across the street, the street itself
      vec3 envRefl(vec3 R){
        vec3 c=skyCol(normalize(vec3(R.x,max(R.y,0.02),R.z)));
        float az=atan(R.z,R.x);
        float fa=az*7.+0.6*sin(az*3.); float cell=floor(fa); float cf=smoothstep(0.,0.18,fract(fa));
        float hh=mix(hash11((cell-1.)*1.31+4.),hash11(cell*1.31+4.),cf);
        float top=0.05+0.30*hh*hh+step(0.86,hh)*0.34;
        float lit=smoothstep(0.15,-0.3,dot(normalize(R.xz+1e-4),normalize(uSunDir.xz)));
        vec3 wallc=mix(S3(0.52,0.28,0.20),S3(0.76,0.64,0.47),step(0.5,hash11(cell*2.7+1.)));
        float rows=0.82+0.18*step(0.35,fract(R.y*26.));
        c=mix(c,wallc*mix(0.16,0.70,lit)*rows,smoothstep(top+0.05,top-0.05,R.y)*0.8);
        c=mix(c,mix(S3(0.20,0.20,0.23),S3(0.55,0.50,0.43),lit*0.6),smoothstep(0.04,-0.08,R.y));
        return c;
      }
      // the room behind the pane. p: point on the glass (metres), d: view ray in the pane's frame (z into the room),
      // sT: direction to the sun in the same frame (z pointing out of the window)
      vec3 room(vec2 p,vec3 d,vec3 sT,float sunlit,float seed,float type,float lod,float blindY){
        bool shop=type>0.5&&type<1.5;
        float r1=hash11(seed*17.3), r2=hash11(seed*41.7), r3=hash11(seed*73.1);
        vec2 a=shop?vec2(-1.2,-0.10):vec2(-0.7-0.9*r1,type>1.5?-1.0:-0.95);
        vec2 b=shop?vec2(vG.x+1.2,vG.y+0.75):vec2(vG.x+0.7+0.9*r2,vG.y+0.55);
        float D=shop?5.5+3.5*r3:3.0+2.6*r3;
        d.z=max(d.z,0.03);
        float tx=abs(d.x)>1e-4?((d.x>0.?b.x:a.x)-p.x)/d.x:1e9;
        float ty=abs(d.y)>1e-4?((d.y>0.?b.y:a.y)-p.y)/d.y:1e9;
        float tz=D/d.z;
        float t=min(tx,min(ty,tz));
        vec3 h=vec3(p,0.)+d*t;
        float lamp=shop?step(0.30,r1):step(0.88,hash11(seed*29.1));   // lights on
        // palette
        vec3 wallc=r2<0.25?S3(0.72,0.68,0.58):r2<0.5?S3(0.61,0.64,0.59):r2<0.75?S3(0.68,0.62,0.55):S3(0.61,0.64,0.67);
        vec3 alb; vec3 nrm; vec3 emis=vec3(0.);
        if(tz<=tx&&tz<=ty){
          nrm=vec3(0.,0.,-1.); alb=wallc;
          float fy=h.y-a.y;
          if(shop){
            // shelving stacked with goods
            float row=fy/0.44, col=h.x/0.21;
            float board=smoothstep(0.10,0.06,fract(row));
            float gh=hash21(vec2(floor(col),floor(row))+seed*7.);
            vec3 goods=mix(mix(S3(0.55,0.33,0.24),S3(0.36,0.42,0.44),step(0.5,gh)),S3(0.70,0.62,0.44),step(0.78,gh));
            goods=mix(goods,S3(0.46,0.38,0.29),0.35)*(0.75+0.5*hash21(vec2(floor(col)*1.3,floor(row)*2.1)+seed));
            float fill=step(fract(row),0.25+0.6*hash21(vec2(floor(col)+3.,floor(row))+seed*3.))*step(0.08,fract(col));
            vec3 sh=mix(S3(0.20,0.14,0.10),goods,fill*lod);
            sh=mix(sh,S3(0.30,0.20,0.13),max(board,(1.-lod)*0.4));
            alb=mix(sh,S3(0.34,0.23,0.15),step(fy,1.0)*step(h.x,a.x+(b.x-a.x)*0.6));   // counter front
          } else {
            alb=mix(alb,alb*0.62,step(fy,0.95));                                              // wainscot
            float dx=h.x-(a.x+0.5+(b.x-a.x-1.9)*r1);
            float door=step(0.,dx)*step(dx,0.9)*step(fy,2.05);
            alb=mix(alb,S3(0.34,0.23,0.15)*(0.8+0.2*step(0.12,abs(fract(vec2(dx/0.9,fy/1.02)).x-0.5))),door*step(0.5,r3)*lod);
            vec2 pc=vec2(h.x-(a.x+(b.x-a.x)*(0.25+0.5*r2)),fy-1.65);
            float pic=step(abs(pc.x),0.34)*step(abs(pc.y),0.26)*step(r3,0.5);
            alb=mix(alb,mix(S3(0.36,0.28,0.18),S3(0.50,0.52,0.46),step(abs(pc.x),0.29)*step(abs(pc.y),0.21)),pic*lod);
          }
        } else if(tx<=ty){
          nrm=vec3(d.x>0.?-1.:1.,0.,0.); alb=wallc*0.92;
          float fy=h.y-a.y;
          if(shop){ float board=smoothstep(0.10,0.06,fract(fy/0.44))*lod; alb=mix(alb*0.8,S3(0.30,0.20,0.13),board*0.6); }
          else alb=mix(alb,alb*0.62,step(fy,0.95));
        } else if(d.y>0.){
          nrm=vec3(0.,-1.,0.); alb=S3(0.80,0.78,0.72);
          // ceiling lamps
          vec2 lc=shop?(fract(vec2(h.x,h.z)/vec2(1.9,1.7)+0.5)-0.5)*vec2(1.9,1.7):vec2(h.x-0.5*(a.x+b.x),h.z-0.5*D);
          float ld=length(lc);
          emis=vec3(1.0,0.82,0.55)*lamp*(smoothstep(0.26,0.14,ld)*3.0+0.22/(1.+ld*ld*6.));
        } else {
          nrm=vec3(0.,1.,0.);
          if(shop){ vec2 tq=vec2(h.x,h.z)/0.33; vec2 tl=floor(tq); float ck=mod(tl.x+tl.y,2.); float fl=lod*(1.-smoothstep(0.2,0.5,max(fwidth(tq.x),fwidth(tq.y)))); alb=mix(S3(0.43,0.41,0.37),mix(S3(0.36,0.34,0.31),S3(0.50,0.48,0.43),ck),fl); }
          else { float pl=fract(h.x/0.13); alb=mix(S3(0.34,0.22,0.13),S3(0.42,0.29,0.17),hash11(floor(h.x/0.13)+seed*50.))*mix(1.,0.85+0.15*smoothstep(0.,0.1,pl),lod*(1.-smoothstep(0.2,0.5,fwidth(h.x/0.13)))); }
        }
        // daylight falls off with depth; lamps fill the room warmly
        float day=0.07+0.50*exp(-h.z*(shop?0.30:0.45))*(0.6+0.4*max(-nrm.z,max(nrm.y,0.3)));
        vec3 light=SKYC*day*(shop?0.85:1.0)+vec3(1.0,0.74,0.42)*lamp*(shop?0.24:0.42);
        // the patch of sun that comes in through the opening
        if(sunlit>0.5&&sT.z>0.04){
          vec2 q=h.xy+sT.xy*((h.z+0.2)/sT.z);
          float sp=inRect(q,vec2(0.),vec2(vG.x,min(vG.y,blindY)))*max(dot(nrm,vec3(sT.xy,-sT.z)),0.);
          light+=SUNC*sp;
        }
        vec3 c=alb*light+emis;
        // window display: goods and dress forms standing just behind a shop pane
        if(shop){
          float ti=0.55/d.z; vec3 hi=vec3(p,0.)+d*ti;
          float cw=0.66; float ci=floor(hi.x/cw); float fx=(fract(hi.x/cw)-0.5)*cw;
          float q1=hash21(vec2(ci,seed*91.)), q2=hash21(vec2(ci,seed*37.+3.)), q3=hash21(vec2(ci,seed*11.+7.));
          float iy=hi.y+0.10;
          float m=0.; vec3 ic=vec3(0.5);
          if(q1>0.72){
            // dress form on a stand
            float torso=step(length(vec2(fx/0.19,(iy-1.18)/0.36)),1.)+step(abs(fx),0.07)*step(1.45,iy)*step(iy,1.62);
            float pole=step(abs(fx),0.02)*step(iy,0.9)+step(abs(fx),0.17)*step(iy,0.05);
            m=min(torso+pole,1.);
            ic=torso>0.5?mix(S3(0.46,0.30,0.24),S3(0.32,0.35,0.39),step(0.5,q2)):S3(0.16,0.13,0.11);
          } else if(q1>0.22){
            // stacked boxes and tins
            float hgt=0.30+0.80*q2, wid=0.15+0.12*q3;
            float tier=floor(iy/0.21);
            float wv=wid*(0.75+0.25*hash21(vec2(tier,ci+seed*5.)));
            m=step(abs(fx),wv)*step(0.,iy)*step(iy,hgt);
            float tc=hash21(vec2(tier*3.1,ci*1.7+seed*13.));
            ic=mix(mix(S3(0.60,0.51,0.36),S3(0.50,0.33,0.25),step(0.45,tc)),S3(0.36,0.41,0.39),step(0.75,tc));
            ic*=mix(1.,0.72+0.28*smoothstep(0.,0.03,fract(iy/0.21)*0.21),lod);
          }
          float sunI=(sunlit>0.5&&sT.z>0.04)?inRect(hi.xy+sT.xy*((0.55+0.2)/sT.z),vec2(0.),vec2(vG.x,vG.y))*sT.z:0.;
          vec3 il=SKYC*0.50+vec3(1.0,0.74,0.42)*lamp*0.30+SUNC*sunI;
          float ilod=1.-smoothstep(0.04,0.16,fwidth(hi.x)+fwidth(hi.y));
          if(ti<t&&hi.x>a.x&&hi.x<b.x) c=mix(c,ic*il,m*ilod);
        }
        return c;
      }
      void main(){
        vec3 V=normalize(cameraPosition-vWP);
        vec3 N=normalize(vWN), T=normalize(vWT);
        bool back=dot(N,V)<0.;
        vec2 p=vUv*vG.xy; float sunlit=floor(vG.w+0.001); float seed=fract(vG.w); float type=vG.z;
        vec3 Nf=back?-N:N;
        vec3 Nw=normalize(Nf+0.02*vec3(vnoise(p*2.3+seed*50.)-.5,vnoise(p*2.9+seed*20.)-.5,vnoise(p*2.1+seed*9.)-.5));
        vec3 R=reflect(-V,Nf);
        vec2 px=fwidth(p);
        float lod=1.-smoothstep(0.02,0.10,max(px.x,px.y));
        // sun in the pane's frame, and how much of it reaches this point past the 20 cm window recess
        vec3 sT=vec3(dot(uSunDir,T),uSunDir.y,dot(uSunDir,N));
        float direct=0.;
        if(sunlit>0.5&&sT.z>0.04&&!back) direct=inRect(p+sT.xy*(0.20/sT.z),vec2(0.),vG.xy);
        // drawn blinds (upper-floor sashes only)
        float blind=step(0.55,hash11(seed*71.3))*step(type,0.5);
        float blindY=blind>0.5?vG.y*(1.0-0.35-0.5*hash11(seed*13.7)):1e3;
        vec3 inter;
        if(back){
          // from inside the building: daylight outside
          inter=mix(uHaze,skyCol(normalize(vec3(-V.x,0.25,-V.z))),0.5)*0.6;
        } else {
          vec3 d=vec3(-dot(V,T),-V.y,dot(V,N));
          inter=room(p,d,sT,sunlit,seed,type,lod,blindY);
          float sy=p.y/0.06, sw=fwidth(sy);                    // slats fade to their average before they can alias
          float slat=mix(0.86,0.72+0.28*smoothstep(0.5-sw,0.5+sw,abs(fract(sy)-0.5)*2.),1.-smoothstep(0.25,0.55,sw));
          vec3 bc=S3(0.74,0.68,0.54)*slat*(SKYC*0.42+SUNC*direct*sT.z*0.8);
          inter=mix(inter,bc,smoothstep(-0.5,0.5,(p.y-blindY)/max(fwidth(p.y),1e-4)));
        }
        vec3 refl=envRefl(R);
        refl=min(refl,vec3(0.62,0.58,0.52));                   // the sun's halo must not blank a whole pane
        float fres=mix(0.12,1.0,pow(1.-max(dot(Nw,V),0.),4.));
        vec3 col=mix(inter*0.9,refl,fres);
        if(sunlit>0.5){
          vec3 Rg=reflect(-V,normalize(Nf+0.05*vec3(vnoise(p*3.1+seed*50.)-.5,vnoise(p*3.7+seed*20.)-.5,vnoise(p*2.7+seed*9.)-.5)));
          col+=vec3(1.0,0.86,0.62)*pow(max(dot(Rg,uSunDir),0.),420.)*2.2;
        }
        // sash / mullions
        // bars keep at least ~1.3 px of width (and fade instead) so distant mullions do not break into dashes
        float bw=0.055; float fr=0.;
        vec2 e=min(p,vG.xy-p); fr=max(BAR(e.x,bw,px.x),BAR(e.y,bw,px.y));
        if(type<0.5){ fr=max(fr,BAR(abs(p.y-vG.y*0.5),0.03,px.y)); fr=max(fr,BAR(abs(p.x-vG.x*0.5),0.018,px.x)*step(vG.x,1.9)); }
        else if(type<1.5){ fr=max(fr,BAR(abs(p.y-min(2.25,vG.y*0.75)),0.035,px.y)); float nm=max(1.,floor(vG.x/1.5)); fr=max(fr,BAR(vG.x/nm*0.5-abs(fract(p.x/vG.x*nm)-0.5)*vG.x/nm,0.025,px.x)); }
        else { float nm=max(2.,floor(vG.x/0.9)); fr=max(fr,BAR(vG.x/nm*0.5-abs(fract(p.x/vG.x*nm)-0.5)*vG.x/nm,0.02,px.x)); fr=max(fr,BAR(abs(p.y-vG.y*0.62),0.025,px.y)); }
        vec3 frameC=mix(S3(0.12,0.16,0.13),S3(0.78,0.75,0.68),step(0.6,vFac));
        if(type>0.5) frameC=S3(0.33,0.32,0.30);
        col=mix(col,frameC*(SKYC*0.45+SUNC*direct*max(sT.z,0.)),fr);
        col=applyFog(col,length(vWP-cameraPosition));
        gl_FragColor=vec4(col,1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// ---- vehicles: vertex-colour parts, crumple deformation, burn ----------------------------------
export function makeVehicleMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.25, flatShading: true });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aPart; attribute vec4 aDmg; attribute vec3 aTint;
        varying float vPart; varying vec4 vDmg; varying vec3 vTint; varying vec3 vOp;
        float vh(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPart=aPart; vDmg=aDmg; vTint=aTint; vOp=position;
        {
          float d=aDmg.x;
          // dents are shared by neighbouring vertices (coarse cells) so a wreck stays a crushed car, not a spiky blob
          vec3 cp=floor(position*1.6+0.5);
          vec3 j=vec3(vh(cp*13.7+aDmg.z*9.),vh(cp*11.3+aDmg.z*5.+2.),vh(cp*17.1+aDmg.z*3.+4.))-0.5;
          vec3 j2=vec3(vh(position*13.7+aDmg.z*9.),vh(position*11.3+aDmg.z*5.+2.),vh(position*17.1+aDmg.z*3.+4.))-0.5;
          transformed+=(j*vec3(0.26,0.20,0.30)+j2*0.03)*d;
          transformed.y-=d*0.42*smoothstep(0.75,1.5,position.y)*(0.5+vh(position.xzx*3.+aDmg.z));
          transformed.y=max(transformed.y,0.02);
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\n' + NOISE + ' varying float vPart; varying vec4 vDmg; varying vec3 vTint; varying vec3 vOp;\n vec3 sEmis; float sRough;'
      )
      .replace(
        '#include <map_fragment>',
        `{
          int part=int(vPart+0.5);
          vec3 c=vTint; sRough=0.38; sEmis=vec3(0.);
          if(part==1){ c=mix(S3(0.10,0.13,0.16),S3(0.34,0.44,0.54),smoothstep(0.9,1.5,vOp.y)); sRough=0.1; }
          else if(part==2){ c=S3(0.045,0.045,0.05); sRough=0.95; }
          else if(part==3){ c=S3(0.62,0.63,0.64); sRough=0.25; }
          else if(part==4){ c=S3(0.95,0.92,0.80); sRough=0.2; }
          else if(part==5){ c=S3(0.55,0.04,0.03); sRough=0.3; }
          else {
            float dust=fbm(vOp.xz*1.3+vDmg.z*30.)*smoothstep(1.2,0.2,vOp.y);
            c=mix(c,S3(0.60,0.50,0.38),dust*0.45);
          }
          float burn=vDmg.y;
          float bn=fbm(vOp.xy*2.+vOp.z*1.3+vDmg.z*17.);
          // burnt-out shell: sooty grey steel with rust and ash, still lit by the sun so the wreck keeps its shape
          vec3 char_=mix(S3(0.36,0.33,0.30),S3(0.56,0.53,0.49),bn);
          char_=mix(char_,S3(0.60,0.33,0.17),smoothstep(0.50,0.72,fbm(vOp.zy*3.1+vDmg.z*7.))*0.7);
          c=mix(c,char_,clamp(burn*1.3-bn*0.3,0.,1.));
          sRough=mix(sRough,0.95,burn);
          sEmis=S3(1.0,0.33,0.07)*vDmg.w*smoothstep(0.66,0.84,bn)*0.8;
          diffuseColor.rgb=c;
        }`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += sEmis;');
  };
  mat.customProgramCacheKey = () => 'veh';
  return mat;
}

// ---- particles (instanced billboards) ----------------------------------------------------------
export function makeParticleMaterial(additive) {
  return new THREE.ShaderMaterial({
    uniforms: { uFogColor: shared.uFogColor, uFogDensity: shared.uFogDensity, uSunDir: shared.uSunDir },
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.OneFactor,
    blendDstAlpha: additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
    defines: additive ? { ADDITIVE: 1 } : {},
    vertexShader: /* glsl */ `
      attribute vec3 iPos; attribute vec4 iPar; attribute vec4 iCol;
      uniform vec3 uSunDir;
      varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vDist; varying float vKind; varying vec3 vL;
      void main(){
        vUv=uv; vCol=iCol; vSeed=fract(iPar.z); vKind=floor(iPar.z);
        vec4 mv=viewMatrix*vec4(iPos,1.0);
        float c=cos(iPar.y), s=sin(iPar.y);
        vec3 lv=(viewMatrix*vec4(uSunDir,0.0)).xyz;
        vL=vec3(lv.xy*mat2(c,-s,s,c),lv.z);          // sun direction in the rotated billboard's frame
        vec2 o=mat2(c,-s,s,c)*(position.xy*vec2(1.0,iPar.w))*iPar.x;
        mv.xy+=o; vDist=-mv.z;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:
      NOISE + FOGFN + /* glsl */ `
      varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vDist; varying float vKind; varying vec3 vL;
      void main(){
        vec2 q=vUv-0.5; float r=length(q)*2.0;
        float a; float lum=1.0; vec3 lit=vec3(0.0);
        if(vKind>0.5){ a=step(abs(q.x)+abs(q.y)*0.8,0.42); }           // hard chip (glass shard / pebble)
        else {
          float n=vnoise(vUv*3.5+vSeed*37.)*0.6+vnoise(vUv*8.+vSeed*11.)*0.4;
          #ifdef ADDITIVE
          a=smoothstep(1.0,0.15,r+ (n-0.5)*0.7)*smoothstep(1.0,0.72,r);
          #else
          a=smoothstep(1.0,0.34,r+(n-0.5)*0.85)*smoothstep(1.0,0.74,r);
            // billowing volume: a lumpy sphere normal, lit by the sun with a soft wrap and darker hollows
            vec2 gq=q*2.0+(vec2(vnoise(vUv*4.5+vSeed*91.),vnoise(vUv*4.5+vSeed*53.+7.))-0.5)*0.9;
            vec3 nn=normalize(vec3(gq,sqrt(max(1.0-dot(gq,gq),0.04))));
            float wrap=dot(nn,normalize(vL))*0.5+0.5;
            lum=wrap*wrap; lit=vec3(1.0,0.80,0.58)*0.085*lum*lum; lum=mix(0.50,1.12,lum)*(0.78+0.44*n);
          #endif
        }
        a*=vCol.a;
        if(vKind<0.5) a*=smoothstep(0.5,4.5,vDist);        // soft puffs thin out near the lens instead of filling the frame
        if(a<0.003) discard;
        vec3 c=vCol.rgb*lum+lit;
        #ifdef ADDITIVE
          float f=exp(-uFogDensity*uFogDensity*vDist*vDist);
          gl_FragColor=vec4(c*a*f,a*f);
        #else
          c=applyFog(c,vDist);
          gl_FragColor=vec4(c*a,a);
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

G.shared = shared;
