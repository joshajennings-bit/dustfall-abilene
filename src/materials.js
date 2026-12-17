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
export function makeGlassMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uSunDir: shared.uSunDir, uHaze: shared.uHaze, uFogColor: shared.uFogColor, uFogDensity: shared.uFogDensity, uTime: shared.uTime },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec4 aG; // width, height, type, seed
      varying vec2 vUv; varying vec3 vWN; varying vec3 vWP; varying vec4 vG;
      void main(){
        vUv=uv; vG=aG;
        vec4 wp=instanceMatrix*vec4(position,1.0);
        vWP=wp.xyz; vWN=normalize(mat3(instanceMatrix)*vec3(0.,0.,1.));
        gl_Position=projectionMatrix*viewMatrix*wp;
      }`,
    fragmentShader:
      NOISE + SKYFN + FOGFN + /* glsl */ `
      varying vec2 vUv; varying vec3 vWN; varying vec3 vWP; varying vec4 vG;
      float BAR(float d,float w,float px){ float we=max(w,px*0.65); return (1.-smoothstep(we-px*0.5,we+px*0.5,d))*clamp(w/we,0.45,1.); }
      void main(){
        vec3 V=normalize(cameraPosition-vWP);
        vec3 N=vWN; if(dot(N,V)<0.) N=-N;
        vec2 p=vUv*vG.xy; float seed=vG.w; float type=vG.z;
        vec3 Nw=normalize(N+0.02*vec3(vnoise(p*2.3+seed*50.)-.5,vnoise(p*2.9+seed*20.)-.5,vnoise(p*2.1+seed*9.)-.5));
        vec3 R=reflect(-V,Nw);
        vec3 refl=skyCol(R);
        // low reflections pick up the street and the block opposite rather than open sky
        refl=mix(refl,S3(0.40,0.33,0.27),smoothstep(type>0.5?0.34:0.16,type>0.5?0.06:-0.04,R.y)*0.85);
        if(R.y<0.) refl=mix(refl,S3(0.26,0.23,0.20),smoothstep(0.,-0.25,R.y));
        float fres=mix(0.14,1.0,pow(1.-max(dot(Nw,V),0.),4.));
        // interior: dark, with drawn blinds / lit rooms on some panes
        vec3 inter=S3(0.10,0.10,0.11)*(0.6+0.6*vnoise(p*0.7+seed*13.));
        float blind=step(0.55,hash11(seed*71.3));
        float bl=step(vUv.y,1.0)*step(1.0-0.35-0.5*hash11(seed*13.7),vUv.y)*blind;
        float slat=0.75+0.25*step(0.5,fract(p.y/0.06));
        inter=mix(inter,S3(0.72,0.66,0.52)*slat*0.5,bl*step(type,0.5));
        float lit=step(0.90,hash11(seed*29.1));
        inter+=S3(1.0,0.72,0.38)*0.55*lit*(0.6+0.4*vnoise(p*1.3));
        if(type>0.5&&type<1.5){
          // shop window: hint of displays
          float disp=smoothstep(0.55,0.0,vUv.y)*vnoise(vec2(p.x*1.7+seed*9.,p.y*2.5));
          inter+=mix(S3(0.55,0.42,0.28),S3(0.30,0.40,0.45),hash11(seed*3.))*disp*0.5;
        }
        refl=min(refl,vec3(0.60,0.56,0.49));                   // the sun's halo must not blank a whole pane
        vec3 col=mix(inter,refl,fres);
        vec3 Rg=reflect(-V,normalize(N+0.05*vec3(vnoise(p*3.1+seed*50.)-.5,vnoise(p*3.7+seed*20.)-.5,vnoise(p*2.7+seed*9.)-.5)));
        col+=vec3(1.0,0.86,0.62)*pow(max(dot(Rg,uSunDir),0.),420.)*2.2;
        // sash / mullions
        // bars keep at least ~1.3 px of width (and fade instead) so distant mullions do not break into dashes
        float bw=0.055; float fr=0.; vec2 px=fwidth(p);
        vec2 e=min(p,vG.xy-p); fr=max(BAR(e.x,bw,px.x),BAR(e.y,bw,px.y));
        if(type<0.5){ fr=max(fr,BAR(abs(p.y-vG.y*0.5),0.03,px.y)); fr=max(fr,BAR(abs(p.x-vG.x*0.5),0.018,px.x)*step(vG.x,1.9)); }
        else if(type<1.5){ fr=max(fr,BAR(abs(p.y-min(2.25,vG.y*0.75)),0.035,px.y)); float nm=max(1.,floor(vG.x/1.5)); fr=max(fr,BAR(vG.x/nm*0.5-abs(fract(p.x/vG.x*nm)-0.5)*vG.x/nm,0.025,px.x)); }
        else { float nm=max(2.,floor(vG.x/0.9)); fr=max(fr,BAR(vG.x/nm*0.5-abs(fract(p.x/vG.x*nm)-0.5)*vG.x/nm,0.02,px.x)); fr=max(fr,BAR(abs(p.y-vG.y*0.62),0.025,px.y)); }
        vec3 frameC=mix(S3(0.12,0.16,0.13),S3(0.78,0.75,0.68),step(0.6,hash11(floor(seed*8.)*1.7)));
        if(type>0.5) frameC=S3(0.33,0.32,0.30);
        float nl=max(dot(N,uSunDir),0.);
        col=mix(col,frameC*(0.70+0.60*nl),fr);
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
