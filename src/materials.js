import * as THREE from 'three';
import { NOISE, SKYFN, FOGFN, BUMPFN, SEG_VERT_PARS, SEG_VERT, SEG_FRAG_PARS, GROUND_FRAG_PARS } from './glsl.js';
import { G } from './ctx.js';

export const SUN_DIR = new THREE.Vector3(-0.72, 0.52, 0.46).normalize(); // late-afternoon sun in the WSW, high enough to reach across a street
export const HAZE = new THREE.Color().setRGB(0.95, 0.83, 0.67, THREE.SRGBColorSpace);
export const FOG_DENSITY = 0.00078;

export const shared = {
  uTime: { value: 0 },
  uSunDir: { value: SUN_DIR },
  uHaze: { value: HAZE },
  uFogColor: { value: HAZE },
  uFogDensity: { value: FOG_DENSITY },
  uCrater: { value: Array.from({ length: 12 }, () => new THREE.Vector4(0, 0, 0, 0)) },   // x, z, radius, seed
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
export function makeSegMaterial(signTex, ghostTex) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, flatShading: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uSignTex = { value: signTex };
    shader.uniforms.uGhostTex = { value: ghostTex };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + SEG_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + SEG_VERT);
    injectSurface(shader, SEG_FRAG_PARS, 'segSurface();', { emissive: true });
  };
  mat.customProgramCacheKey = () => 'seg';
  return mat;
}

// ---- ground ------------------------------------------------------------------------------------
export function makeGroundMaterial(maskTex, ext, occTex, occExt) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uMask = { value: maskTex };
    shader.uniforms.uOcc = { value: occTex };
    shader.uniforms.uOccExt = { value: occExt };
    shader.uniforms.uExt = { value: ext };
    shader.uniforms.uCrater = shared.uCrater;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n varying vec3 vWp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    injectSurface(shader, GROUND_FRAG_PARS, 'groundSurface();');
  };
  mat.customProgramCacheKey = () => 'ground3';
  return mat;
}

// ---- sky dome ----------------------------------------------------------------------------------
export function makeSky() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSunDir: shared.uSunDir, uHaze: shared.uHaze, uTime: shared.uTime, uFogDensity: shared.uFogDensity },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir=position; vec4 p=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.0); gl_Position=p.xyww; }`,
    fragmentShader:
      NOISE + SKYFN + /* glsl */ `
      uniform float uTime; uniform float uFogDensity; varying vec3 vDir;
      void main(){
        vec3 d=normalize(vDir);
        vec3 c=skyCol(d);
        float sd=max(dot(d,uSunDir),0.);
        // a low line of mesquite and far rooftops along the horizon, mostly lost in the haze
        vec2 hd=normalize(d.xz+1e-5);
        float rh=0.002+0.007*fbm(hd*5.+3.)+0.004*vnoise(hd*46.+9.);
        // below it, the prairie carries on past the modelled ground, fading into the haze like the fogged terrain does
        float gt=max(cameraPosition.y,1.5)/max(-d.y,0.004), gf=1.-exp(-uFogDensity*uFogDensity*gt*gt);
        vec3 land=mix(S3(0.47,0.45,0.30)*1.45,uHaze,max(gf,0.72*step(0.,d.y)));
        c=mix(c,land,1.-smoothstep(rh-0.0015,rh+0.0015,d.y));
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
          vec3 lit=mix(S3(1.0,0.87,0.70),S3(1.0,0.68,0.42),pow(sd,2.0));
          vec3 under=mix(S3(0.72,0.62,0.66),S3(0.86,0.58,0.44),pow(sd,2.0));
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
      // a wall of shelving stacked with goods (u along the wall, v up from the floor)
      vec3 shelves(vec2 uv,float seed,float lod){
        float row=uv.y/0.44, col=uv.x/0.21;
        float board=smoothstep(0.10,0.06,fract(row));
        float gh=hash21(vec2(floor(col),floor(row))+seed*7.);
        vec3 goods=mix(mix(S3(0.55,0.33,0.24),S3(0.36,0.42,0.44),step(0.5,gh)),S3(0.70,0.62,0.44),step(0.78,gh));
        goods=mix(goods,S3(0.46,0.38,0.29),0.35)*(0.75+0.5*hash21(vec2(floor(col)*1.3,floor(row)*2.1)+seed));
        float fill=step(fract(row),0.25+0.6*hash21(vec2(floor(col)+3.,floor(row))+seed*3.))*step(0.08,fract(col));
        float fl=lod*(1.-smoothstep(0.25,0.6,fwidth(col)));
        vec3 sh=mix(S3(0.20,0.14,0.10),goods,fill*fl);
        return mix(sh,S3(0.30,0.20,0.13),max(board*fl,(1.-fl)*0.4));
      }
      // the room behind the pane. p: point on the glass (metres), d: view ray in the pane's frame (z into the room),
      // sT: direction to the sun in the same frame (z pointing out of the window)
      float gTrade=0.;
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
        float trade=gTrade;                       // 0 general store, 1 clothing, 2 cafe, 3 furniture and offices
        // palette
        vec3 wallc=r2<0.25?S3(0.72,0.68,0.58):r2<0.5?S3(0.61,0.64,0.59):r2<0.75?S3(0.68,0.62,0.55):S3(0.61,0.64,0.67);
        vec3 alb; vec3 nrm; vec3 emis=vec3(0.);
        if(tz<=tx&&tz<=ty){
          nrm=vec3(0.,0.,-1.); alb=wallc;
          float fy=h.y-a.y;
          if(shop){
            if(trade<0.5){
              alb=shelves(vec2(h.x,fy),seed,lod);
              alb=mix(alb,S3(0.34,0.23,0.15),step(fy,1.0)*step(h.x,a.x+(b.x-a.x)*0.6));   // counter front
            } else if(trade<1.5){
              // clothing: garments on a rail, hat boxes on the shelf above
              float gx=h.x/0.17, gi=floor(gx), gh=hash21(vec2(gi,seed*9.));
              float len=0.55+0.5*hash21(vec2(gi+7.,seed*5.));
              float gar=step(0.12,fract(gx))*step(1.62-len,fy)*step(fy,1.62)*step(0.22,gh);
              vec3 gc=gh<0.5?S3(0.30,0.33,0.40):gh<0.7?S3(0.52,0.30,0.26):gh<0.85?S3(0.66,0.62,0.52):S3(0.24,0.30,0.26);
              float gl=lod*(1.-smoothstep(0.25,0.6,fwidth(gx)));
              alb=mix(alb,mix(S3(0.38,0.36,0.36),gc*(0.8+0.3*hash21(vec2(gi,3.))),gl),gar*mix(0.6,1.,gl));
              alb=mix(alb,S3(0.50,0.45,0.36),step(abs(fy-1.66),0.018));
              if(fy>2.05&&fy<2.5) alb=shelves(vec2(h.x*0.6,fy-2.05),seed+0.3,lod);
              alb=mix(alb,alb*0.6,step(fy,0.12));
            } else if(trade<2.5){
              // cafe: counter with machines on it, a menu board above
              alb=mix(alb,S3(0.30,0.20,0.13),step(fy,1.05));
              alb=mix(alb,S3(0.62,0.58,0.50),step(abs(fy-1.05),0.03));
              float mx=h.x/0.55, mh=hash21(vec2(floor(mx),seed*3.));
              float mach=step(0.2,fract(mx))*step(fract(mx),0.75)*step(1.08,fy)*step(fy,1.26+0.3*mh)*step(0.45,mh);
              alb=mix(alb,mix(S3(0.55,0.56,0.57),S3(0.45,0.16,0.12),step(0.8,mh)),mach*lod);
              vec2 mb=vec2(h.x-(a.x+b.x)*0.5,fy-2.05);
              float bd=step(abs(mb.x),(b.x-a.x)*0.28)*step(abs(mb.y),0.42);
              float ln=step(0.55,fract(mb.y/0.12))*step(0.2,fract(mb.x/0.9))*step(hash21(floor(vec2(mb.x/0.9,mb.y/0.12))+seed),0.8);
              alb=mix(alb,mix(S3(0.07,0.09,0.08),S3(0.75,0.74,0.66),ln*lod*0.8*(1.-smoothstep(0.2,0.5,fwidth(mb.y/0.12)))),bd);
            } else {
              // furniture and offices: panelled dado, framed pictures
              alb=mix(alb,S3(0.36,0.25,0.16)*(0.85+0.15*step(0.06,abs(fract(h.x/0.8)-0.5))*lod),step(fy,1.1));
              float px=h.x/1.4, ph=hash21(vec2(floor(px),seed*13.));
              vec2 pc=vec2((fract(px)-0.5)*1.4,fy-1.85);
              float fr=step(abs(pc.x),0.36)*step(abs(pc.y),0.28)*step(0.3,ph), inn=step(abs(pc.x),0.31)*step(abs(pc.y),0.23);
              alb=mix(alb,mix(S3(0.30,0.22,0.13),mix(S3(0.50,0.54,0.50),S3(0.60,0.48,0.36),step(0.65,ph)),inn),fr*lod);
            }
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
          if(shop&&trade<0.5) alb=shelves(vec2(h.z,fy),seed+0.61,lod);
          else alb=mix(alb,shop?S3(0.36,0.25,0.16):alb*0.62,step(fy,shop?1.05:0.95));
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
          if(trade>0.5&&trade<1.5){
            // clothing: dress forms on stands
            if(q1>0.30){
              float torso=step(length(vec2(fx/0.19,(iy-1.18)/0.36)),1.)+step(abs(fx),0.07)*step(1.45,iy)*step(iy,1.62);
              float pole=step(abs(fx),0.02)*step(iy,0.9)+step(abs(fx),0.17)*step(iy,0.05);
              m=min(torso+pole,1.);
              ic=torso>0.5?(q2<0.33?S3(0.46,0.30,0.24):q2<0.66?S3(0.32,0.35,0.39):S3(0.60,0.56,0.46)):S3(0.16,0.13,0.11);
            }
          } else if(trade>1.5&&trade<2.5){
            // cafe: a small table with two chairs
            if(q1>0.25){
              float top_=step(abs(fx),0.21)*step(abs(iy-0.74),0.022), leg=step(abs(fx),0.022)*step(iy,0.74)+step(abs(fx),0.13)*step(iy,0.03);
              float ch=step(abs(abs(fx)-0.27),0.035)*step(iy,0.92)*step(0.44,iy)+step(abs(abs(fx)-0.23),0.075)*step(abs(iy-0.45),0.02)+step(abs(abs(fx)-0.20),0.014)*step(iy,0.45);
              m=min(top_+leg+ch,1.);
              ic=top_>0.5?S3(0.66,0.63,0.56):S3(0.14,0.11,0.09);
            }
          } else if(trade>2.5){
            // furniture: an armchair or a low cabinet
            if(q1>0.30){
              float wide=0.24+0.06*q3;
              float body=q2>0.5?step(abs(fx),wide)*step(0.08,iy)*step(iy,0.46)+step(abs(fx),wide)*step(iy,0.86)*step(0.46,iy)*step(wide-0.07,abs(fx))+step(abs(fx),wide-0.07)*step(0.46,iy)*step(iy,0.90)
                                :step(abs(fx),wide+0.04)*step(0.06,iy)*step(iy,0.78);
              m=min(body,1.);
              ic=q2>0.5?mix(S3(0.42,0.27,0.22),S3(0.28,0.34,0.33),step(0.5,q3)):S3(0.34,0.23,0.14)*(0.85+0.15*step(0.02,abs(fx)));
              ic*=mix(1.,0.8+0.2*step(0.47,iy),lod);
            }
          } else if(q1>0.22){
            // general store: stacked boxes and tins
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
        if(back) discard;                                      // from inside, a window is just the opening
        vec2 p=vUv*vG.xy; float sunlit=floor(vG.w+0.001); float seed=fract(vG.w); float broken=step(7.5,mod(vG.z,16.)); float type=mod(vG.z,8.); gTrade=floor(vG.z/16.+0.01);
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
        float fres=mix(type>0.5&&type<1.5?0.18:0.27,1.0,pow(1.-max(dot(Nw,V),0.),4.));   // upper sashes mirror the sky; shop windows stay clear enough to see in
        float shard=1.;
        if(broken>0.5){
          // blown out: teeth of glass left round the frame, the room behind dark and dusty
          vec2 e0=min(p,vG.xy-p); float ed=min(e0.x,e0.y);
          float ang=atan(p.y-vG.y*0.5,p.x-vG.x*0.5);
          float tooth=(0.03+0.42*pow(vnoise(vec2(ang*6.+seed*40.,seed*9.)),2.)*min(vG.x,vG.y)*0.5)*step(0.30,vnoise(vec2(ang*2.3+seed*13.,3.)));
          float aw=max(px.x,px.y);
          shard=1.-smoothstep(tooth-aw,tooth+aw,ed);
          inter*=0.55*(0.8+0.4*vnoise(p*1.7+seed*5.));
          inter=mix(inter,S3(0.80,0.86,0.88)*SKYC*0.30,shard*0.22);
          inter+=S3(0.9,0.95,1.0)*0.16*shard*(1.-smoothstep(0.0,0.012+aw,abs(ed-tooth)));       // bright broken edge
        }
        vec3 col=mix(inter*0.9,refl,fres*shard);
        if(sunlit>0.5&&shard>0.5){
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
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2, side: THREE.DoubleSide });
  const VARY = 'flat varying float vPart; varying vec4 vDmg; varying vec3 vTint; varying vec3 vOp; varying vec2 vWh; flat varying vec4 vDA; flat varying vec4 vDB; flat varying vec4 vDC; flat varying vec4 vDD;';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute float aPart; attribute vec4 aDmg; attribute vec3 aTint; attribute vec2 aWh; attribute vec4 aDimA; attribute vec4 aDimB; attribute vec4 aDimC; attribute vec4 aDimD;
        ${VARY}
        float vh(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
        vec3 vh3(vec3 c,float s){return vec3(vh(c*13.7+s*9.),vh(c*11.3+s*5.+2.),vh(c*17.1+s*3.+4.));}
        vec3 vn3(vec3 p){
          vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); float s=aDmg.z;
          return mix(mix(mix(vh3(i,s),vh3(i+vec3(1,0,0),s),f.x),mix(vh3(i+vec3(0,1,0),s),vh3(i+vec3(1,1,0),s),f.x),f.y),
                     mix(mix(vh3(i+vec3(0,0,1),s),vh3(i+vec3(1,0,1),s),f.x),mix(vh3(i+vec3(0,1,1),s),vh3(i+vec3(1,1,1),s),f.x),f.y),f.z);
        }`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPart=aPart; vDmg=aDmg; vTint=aTint; vOp=position; vWh=aWh; vDA=aDimA; vDB=aDimB; vDC=aDimC; vDD=aDimD;
        {
          float d=min(aDmg.x,1.), wk=clamp(aDmg.x-1.,0.,1.);
          // crumpling: smooth noise pushes the panels inward and shoves the shell about, so a wreck stays a crushed
          // car with dents and folds rather than a pile of spikes; wheels are only shoved, not dented
          vec3 n1=vn3(position*1.5+7.), n2=vn3(position*4.3+19.);
          float shell=step(aPart,1.5)+step(5.5,aPart);
          vec3 push=-normal*(0.03+0.30*n1.x*n1.x+0.05*n2.x)*shell;
          vec3 shove=(n1-0.5)*vec3(0.20,0.08,0.24)+(n2-0.5)*0.04;
          transformed+=(push+shove)*(d+wk*0.9);
          transformed.y-=d*0.36*smoothstep(0.75,1.5,position.y)*(0.35+0.9*n1.y);
          // a wreck that keeps being hit: the roof comes down to the waistline, wheels are torn off one by one and
          // the body settles onto the road
          float yB=aDimC.w, up=max(position.y-yB,0.);
          transformed.y-=up*(0.9-0.25*n1.y)*smoothstep(0.18,0.62,wk);
          transformed.x*=1.+0.10*wk*smoothstep(0.3,1.2,position.y); transformed.y-=0.22*wk*(0.5+0.5*cos(position.z*1.1))*step(0.4,position.y);
          bool wheel=aPart>1.5&&aPart<3.5;
          if(wheel){
            float wi=step(0.,position.x)+2.*step(0.,position.z);
            if(wk>=0.2+0.15*mod(wi+floor(aDmg.z*4.),4.)) transformed=vec3(0.,0.3,0.);
            transformed.y-=aDimC.y*0.5*smoothstep(0.15,0.7,wk);
          } else transformed.y-=(aDimC.y-0.03)*smoothstep(0.15,0.7,wk)*smoothstep(0.,0.4,position.y);
          transformed.y=max(transformed.y,0.02);
        }`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\n' + NOISE + VARY + /* glsl */ `
        vec3 sEmis; float sRough; float sGloss;
        float vbox(vec2 p,vec2 c,vec2 h,float e){ vec2 d=abs(p-c)-h; return 1.-smoothstep(-e,e,max(d.x,d.y)); }
        // what the paint and glass mirror: sky overhead, a soft band of facades above the horizon, the street below
        vec3 vehEnv(vec3 R){
          vec3 sky=mix(S3(0.88,0.82,0.72)*1.15,S3(0.30,0.40,0.57)*0.95,pow(clamp(R.y,0.,1.),0.45));
          vec3 c=mix(sky,S3(0.40,0.32,0.26)*0.55,smoothstep(0.17,0.06,R.y)*0.8);
          return mix(S3(0.30,0.29,0.28)*0.5,c,smoothstep(-0.08,0.02,R.y));
        }`
      )
      .replace(
        '#include <map_fragment>',
        `{
          int part=int(vPart+0.5), kind=int(vDC.x+0.5);
          vec3 c=vTint; sRough=0.30; sEmis=vec3(0.); sGloss=1.;
          float zf=vDA.x, zr=vDA.y, yH=vDA.z, yT=vDA.w, hw=vDB.x, clr=vDC.y, gr=vDC.z, yB=vDC.w;
          float ax=abs(vOp.x), fz=zf-vOp.z, rz=vOp.z-zr;
          float wk=clamp(vDmg.x-1.,0.,1.);
          // a burnt-out car has no glass left; a wreck that keeps being hit loses its bonnet, doors, boot lid and
          // roof skin (the same pieces fly off as debris) and what stays is torn full of holes
          if(part==1&&vDmg.y>0.97) discard;
          if(wk>0.&&part!=2&&part!=3){
            bool flankW=ax>0.80*hw&&vOp.y>clr+0.20&&vOp.y<yB+0.02;
            if(wk>=0.12&&vOp.z>vDB.y+0.12&&fz>0.30&&ax<0.84*hw&&vOp.y>yH-0.04) discard;
            if(flankW&&vOp.z<vDB.y&&vOp.z>vDB.z+0.04&&wk>=(vOp.x>0.?0.22:0.30)) discard;
            if(wk>=0.42&&rz<0.10&&ax<0.82*hw&&vOp.y>clr+0.30) discard;
            if(flankW&&wk>=0.50&&vOp.z<vDB.z-0.04&&vOp.z>vDB.w&&fract(vDmg.z*7.3)<0.75) discard;
            if(wk>=0.62&&vOp.y>yB+0.06&&ax<0.74*hw) discard;
            if(fbm(vOp.zy*1.5+vOp.x*1.1+vDmg.z*23.)<wk*0.42-0.06) discard;
          }
          float e=0.002+0.7*max(fwidth(vOp.y),max(fwidth(vOp.z),fwidth(vOp.x)));
          if(part==1){
            // glass: a dark cabin seen through it, lighter where the far windows show, with the seats' headrests
            float gy=clamp((vOp.y-yB)/0.42,0.,1.);
            float thru=smoothstep(0.15,0.75,gy);
            float hr=max(vbox(vOp.zy,vec2(vDB.z+0.33,yB+0.17),vec2(0.10,0.13),0.03),vbox(vOp.zy,vec2(vDB.w+0.30,yB+0.17),vec2(0.10,0.13),0.03))*smoothstep(0.55,0.75,ax/hw);
            c=mix(S3(0.030,0.040,0.048),S3(0.17,0.22,0.26),thru*(1.-0.85*hr)); sRough=0.04; sGloss=2.3;
            // a black rubber surround so the glass reads against dark paint as well as light
            c=mix(S3(0.012,0.012,0.013),c,smoothstep(0.0,0.035,vOp.y-yB)); 
            // hit hard enough, safety glass crazes white
            float cz=smoothstep(0.22,0.55,vDmg.x)*smoothstep(0.25,0.6,fbm(vOp.zy*5.+vOp.x*3.+vDmg.z*11.));
            c=mix(c,S3(0.52,0.58,0.58),cz); sRough=mix(sRough,0.7,cz); sGloss*=1.-0.8*cz;
          }
          else if(part==2){ float r=length(vWh); c=S3(0.048,0.048,0.052)*(1.+0.8*smoothstep(0.10,0.0,abs(r-1.24))); sRough=0.9; sGloss=0.; }
          else if(part==3){
            // alloy wheel: five spokes, a hub and a rim lip, the gaps showing the dark behind
            float r=length(vWh), an=atan(vWh.y,vWh.x);
            float sp=abs(fract(an*0.7958+0.5)-0.5)*2.;
            float w=fwidth(r)+0.02;
            float m=max(1.-smoothstep(0.30,0.30+w*2.,sp),max(1.-smoothstep(0.24,0.24+w,r),smoothstep(0.86-w,0.86,r)));
            c=mix(S3(0.025,0.025,0.03),S3(0.62,0.63,0.65)*(0.62+0.38*smoothstep(0.15,0.85,r)),m); sRough=mix(0.9,0.26,m); sGloss=m*0.7;
          }
          else if(part==6){ c=S3(0.055,0.055,0.058); sRough=0.6; sGloss=0.25; }
          else {
            float dust=fbm(vOp.xz*1.3+vDmg.z*30.)*smoothstep(1.0,0.2,vOp.y);
            c=mix(c,S3(0.60,0.50,0.38),dust*0.30); sRough+=dust*0.3; sGloss-=dust*0.5;
            // which face the model wears. Pickups and the big SUV: 0 lamps like brackets round a two-bar grille,
            // 1 slit lamps over stacked ones and one wide bar, 2 a grille that runs down into the bumper.
            int ts=kind==1?0:(kind==6||kind==3)?1:kind==7?2:-1;
            bool truck=ts>=0, van=(kind==4), jeep=(kind==8), coupe=(kind==9);
            // door shut lines and handles on the flanks; a pickup also shows the gap between cab and bed
            float flank=smoothstep(0.80,0.90,ax/hw)*step(clr+0.09,vOp.y)*step(vOp.y,van?1.98:yB+0.03);
            float ln=min(abs(vOp.z-vDB.y),min(abs(vOp.z-vDB.z),abs(vOp.z-vDB.w)));
            if(vDD.w>-50.) ln=min(ln,abs(vOp.z-vDD.w)*0.45);
            c*=1.-0.75*flank*(1.-smoothstep(0.004,0.004+e,ln));
            float hy=van?yB-0.12:yB-0.10;
            float hd=max(vbox(vOp.zy,vec2(vDB.z+0.17,hy),vec2(0.075,0.016),e),coupe?0.:vbox(vOp.zy,vec2(vDB.w+0.17,hy),vec2(0.075,0.016),e))*flank;
            c=mix(c,c*0.45+0.02,hd);
            // black arch mouldings on the crossovers, the off-roader and the third pickup
            if(kind==2||kind==7||kind==8||kind==10){
              float wy=vDD.z-0.075, mw=kind==8?0.075:kind==7?0.055:0.034;
              float ar=min(abs(length(vec2(vOp.z-vDD.x,vOp.y-wy))-vDD.z-mw+0.004),abs(length(vec2(vOp.z-vDD.y,vOp.y-wy))-vDD.z-mw+0.004));
              float tr=(1.-smoothstep(mw-e,mw+e,ar))*smoothstep(0.80,0.90,ax/hw)*step(wy-0.05,vOp.y);
              c=mix(c,S3(0.055,0.055,0.058),tr); sRough=mix(sRough,0.6,tr); sGloss*=1.-0.75*tr;
            }
            float nose=1.-smoothstep(0.10,0.16,fz);
            vec2 fp=vec2(ax,vOp.y);
            float hl=0., led=0., gm=0., im=0., bmp=0., amber=0.;
            vec3 grc=S3(0.015,0.015,0.018);
            float by=clr+0.25, bz=min(fz,rz);
            if(ts==0){
              // lamps like a pair of square brackets facing each other, the grille between them with two heavy bars
              float x0=0.60*hw, x1=0.975*hw, yt=yH+0.125, yb=yH-0.155;
              float outer=vbox(fp,vec2((x0+x1)*0.5,(yt+yb)*0.5),vec2((x1-x0)*0.5,(yt-yb)*0.5),e);
              float inner=vbox(fp,vec2((x0+x1)*0.5-0.05,(yt+yb)*0.5),vec2((x1-x0)*0.5,(yt-yb)*0.5-0.045),e);
              float wrap=(1.-smoothstep((yt-yb)*0.5-e,(yt-yb)*0.5+e,abs(vOp.y-(yt+yb)*0.5)))*smoothstep(0.93*hw,0.96*hw,ax)*(1.-smoothstep(0.22,0.26,fz));
              hl=max(outer*nose,wrap); led=outer*(1.-inner)*nose;
              float pr=length(fp-vec2(0.76*hw,(yt+yb)*0.5));
              led=max(led,hl*nose*(1.-smoothstep(0.034-e,0.034+e,pr))*0.7);
              float gw=x0-0.035, gcy=(yt+yb)*0.5-0.02, gh=(yt-yb)*0.5+0.03;
              gm=vbox(fp,vec2(0.,gcy),vec2(gw,gh),e)*nose;
              float hexm=step(0.5,fract(vOp.y/0.045))*0.5+0.5;
              grc=S3(0.02,0.02,0.024)*hexm;
              float bars=1.-smoothstep(0.036-e,0.036+e,abs(abs(vOp.y-gcy)-gh*0.36));
              float fr=1.-vbox(fp,vec2(0.,gcy),vec2(gw-0.04,gh-0.035),e);
              grc=mix(grc,S3(0.44,0.45,0.46),max(bars,fr));
              bmp=(1.-smoothstep(0.105-e,0.105+e,abs(vOp.y-by)))*(1.-smoothstep(0.34,0.38,bz));
              im=vbox(fp,vec2(0.,by),vec2(0.42*hw,0.05),e)*nose;
            } else if(ts==1){
              // a slit of running lamp at the top corners, the main lamps stacked under it, and one wide bar in the
              // body colour straight across a tall black grille
              float slit=vbox(fp,vec2(0.76*hw,yH+0.115),vec2(0.215*hw,0.020),e);
              float box=vbox(fp,vec2(0.815*hw,yH-0.035),vec2(0.155*hw,0.10),e);
              float wrap=(1.-smoothstep(0.13-e,0.13+e,abs(vOp.y-yH)))*smoothstep(0.93*hw,0.96*hw,ax)*(1.-smoothstep(0.20,0.24,fz));
              hl=max(max(slit,box)*nose,wrap);
              float pr=min(length(fp-vec2(0.815*hw,yH+0.015)),length(fp-vec2(0.815*hw,yH-0.085)));
              led=max(slit*nose,box*nose*(1.-smoothstep(0.036-e,0.036+e,pr))*0.75);
              float gt=yH+0.15, gb=clr+0.40, gw=0.655*hw;
              gm=vbox(fp,vec2(0.,(gt+gb)*0.5),vec2(gw,(gt-gb)*0.5),e)*nose;
              vec2 hx=vec2(ax/0.05,vOp.y/0.043+step(0.5,fract(ax/0.1))*0.5);
              grc=S3(0.016,0.016,0.019)*(0.6+0.8*smoothstep(0.30,0.42,max(abs(fract(hx.x)-0.5),abs(fract(hx.y)-0.5))));
              float bar=1.-smoothstep(0.048-e,0.048+e,abs(vOp.y-(yH-0.02)));
              gm*=1.-bar*0.999;                                   // the bar is paint: leave the body colour there
              float fr=1.-vbox(fp,vec2(0.,(gt+gb)*0.5),vec2(gw-0.028,(gt-gb)*0.5-0.028),e);
              grc=mix(grc,S3(0.40,0.41,0.42),fr);
              bmp=(1.-smoothstep(0.10-e,0.10+e,abs(vOp.y-by)))*(1.-smoothstep(0.34,0.38,bz))*max(step(0.60*hw,ax),step(0.2,rz<fz?1.:0.));
              im=vbox(fp,vec2(0.,by-0.01),vec2(0.56*hw,0.075),e)*nose;
            } else if(ts==2){
              // slim lamps with a drop at the outer end, either side of a grille that widens upward and reaches into
              // the bumper; no bright metal anywhere
              float strip=vbox(fp,vec2(0.825*hw,yH+0.075),vec2(0.155*hw,0.036),e);
              float drop=vbox(fp,vec2(0.915*hw,yH-0.02),vec2(0.062*hw,0.11),e);
              float wrap=(1.-smoothstep(0.045-e,0.045+e,abs(vOp.y-yH-0.07)))*smoothstep(0.93*hw,0.96*hw,ax)*(1.-smoothstep(0.26,0.30,fz));
              hl=max(max(strip,drop)*nose,wrap);
              led=max(strip*(1.-smoothstep(0.012-e,0.012+e,abs(vOp.y-yH-0.10))),drop*(1.-smoothstep(0.012-e,0.012+e,abs(ax-0.955*hw))))*nose;
              float gt=yH+0.13, gb=clr+0.16, gk=clamp((vOp.y-gb)/(gt-gb),0.,1.);
              float gw=mix(0.50,0.665,smoothstep(0.,0.55,gk))*hw;
              float inY=(1.-smoothstep(gt-e,gt+e,vOp.y))*smoothstep(gb-e,gb+e,vOp.y);
              gm=inY*(1.-smoothstep(gw-e,gw+e,ax))*nose;
              float sl=abs(fract(vOp.y/0.075)-0.5)*2.;
              grc=mix(S3(0.012,0.012,0.014),S3(0.075,0.075,0.08),smoothstep(0.45,0.6,sl));
              float fr=max(smoothstep(gw-0.055,gw-0.055+e,ax),max(smoothstep(gt-0.05,gt-0.05+e,vOp.y),1.-smoothstep(gb+0.045,gb+0.045+e,vOp.y)));
              grc=mix(grc,S3(0.045,0.045,0.05),fr);
              float bb=(1.-smoothstep(0.10-e,0.10+e,abs(vOp.y-by)))*(1.-smoothstep(0.34,0.38,bz))*step(fz,rz);
              c=mix(c,S3(0.06,0.06,0.065),bb*step(gw+0.02,ax)*0.0);   // front bumper stays in the body colour
              bmp=(1.-smoothstep(0.10-e,0.10+e,abs(vOp.y-by)))*(1.-smoothstep(0.34,0.38,rz));          // bright only at the tail
            } else if(jeep){
              // round lamps and a row of seven upright slots between them, small amber lamps on the wings
              float pr=length(fp-vec2(0.60*hw,yH));
              hl=(1.-smoothstep(0.098-e,0.098+e,pr))*nose;
              led=hl*max(smoothstep(0.070,0.078,pr),1.-smoothstep(0.030-e,0.030+e,pr));
              float sx=ax/0.118, si=floor(sx+0.5);
              float slot=vbox(vec2((sx-si)*0.118,vOp.y),vec2(0.,yH-0.005),vec2(0.030,0.118),e)*step(si,3.5)*step(ax,0.47*hw);
              gm=slot*nose; grc=S3(0.012,0.012,0.014);
              amber=(1.-smoothstep(0.036-e,0.036+e,length(fp-vec2(0.87*hw,yH-0.01))))*nose;
              float bb=(1.-smoothstep(0.085-e,0.085+e,abs(vOp.y-by-0.02)))*(1.-smoothstep(0.30,0.34,bz));
              c=mix(c,S3(0.05,0.05,0.055),bb); sRough=mix(sRough,0.6,bb); sGloss*=1.-0.8*bb;
            } else {
              // cars, crossovers and the van: slim lamps that wrap round the corners, a slim grille over a lower intake
              float x0=(van?0.52:coupe?0.50:0.42)*hw;
              float hh=(van?0.085:coupe?0.045:kind==10?0.065:0.055)*(1.-0.5*smoothstep(0.10,0.46,fz))*mix(0.75,1.0,smoothstep(x0,0.9*hw,ax));
              hl=(1.-smoothstep(hh-e,hh+e,abs(vOp.y-yH)))*smoothstep(x0-e,x0+e,ax)*(1.-smoothstep(0.44,0.48,fz));
              led=hl*(1.-smoothstep(hh*0.32-e,hh*0.32+e,abs(vOp.y-yH-hh*0.55)));
              float pr=min(length(vec2(ax-0.60*hw,vOp.y-yH+hh*0.2)),length(vec2(ax-0.80*hw,vOp.y-yH+hh*0.2)));
              led=max(led,hl*nose*(1.-smoothstep(0.024-e,0.024+e,pr))*0.8);
              float gw=(van?0.46:coupe?0.47:kind==10?0.40:0.38)*hw;
              float gcy=yH-gr*0.5+(coupe?-0.02:0.02);
              // the coupe's grille is a wide six-sided mouth
              float gwy=coupe?gw*(1.-0.35*abs(vOp.y-gcy)/(gr*0.5)):gw;
              gm=vbox(fp,vec2(0.,gcy),vec2(gwy,gr*0.5),e)*nose;
              float sy=vOp.y/0.04, sw=fwidth(sy);
              float slat=mix(0.5,smoothstep(0.5-sw,0.5+sw,abs(fract(sy)-0.5)*2.),1.-smoothstep(0.3,0.6,sw));
              grc=mix(S3(0.015,0.015,0.018),S3(0.13,0.13,0.14),slat);
              float y0=clr+0.13, y1=gcy-gr*0.5-0.05;
              im=(y1>y0+0.03)?vbox(fp,vec2(0.,(y0+y1)*0.5),vec2(0.66*hw,(y1-y0)*0.5),e)*nose:0.;
            }
            vec3 lamp=mix(S3(0.07,0.075,0.085),S3(0.90,0.93,0.97),led);
            // tail lamps: upright lamps on the corners of trucks, vans and the off-roader; three upright bars a side
            // on the coupe; on the other cars a cluster at each corner, deeper at the outside and wrapping onto the wing
            float tl;
            if(truck||van||jeep){
              float th=van?0.25:jeep?0.09:0.17, tw=jeep?0.07:0.12;
              tl=smoothstep(0.80*hw-e,0.80*hw+e,ax)*vbox(vec2(rz,vOp.y),vec2(0.,yT-0.04),vec2(tw,th),e);
              if(ts==0) tl*=1.-vbox(vec2(ax,vOp.y),vec2(0.86*hw,yT-0.04),vec2(0.05*hw,th-0.045),e)*step(rz,0.05);   // a bracket again
            } else if(coupe){
              float bx=(ax-0.50*hw)/(0.135*hw), bi=floor(bx);
              tl=step(0.,bx)*step(bi,2.5)*step(0.22,fract(bx))*(1.-smoothstep(0.085-e,0.085+e,abs(vOp.y-yT)))*(1.-smoothstep(0.08,0.12,rz));
            } else {
              float th=mix(0.028,0.072,smoothstep(0.40*hw,0.92*hw,ax));
              tl=(1.-smoothstep(th-e,th+e,abs(vOp.y-yT)))*smoothstep(0.40*hw-e,0.40*hw+e,ax)*(1.-smoothstep(0.30,0.34,rz));
              if(kind==10) tl=max(tl,(1.-smoothstep(0.02-e,0.02+e,abs(vOp.y-yT)))*(1.-smoothstep(0.06,0.10,rz)));   // a light bar right across
            }
            c=mix(c,S3(0.50,0.51,0.53),bmp);
            c=mix(c,grc,max(gm,im)); c=mix(c,lamp,hl); c=mix(c,S3(0.85,0.42,0.06),amber); c=mix(c,S3(0.46,0.025,0.02),tl);
            float fit=max(max(gm,im),max(hl,tl));
            sRough=mix(sRough,0.16,bmp); sGloss=mix(sGloss,1.5,bmp);
            sRough=mix(sRough,mix(0.5,0.10,max(hl,tl)),fit); sGloss=mix(sGloss,max(hl,tl)*1.7,fit);
            sEmis=S3(0.9,0.05,0.03)*tl*0.10*(1.-vDmg.y);
          }
          float burn=vDmg.y;
          float bn=fbm(vOp.xy*2.+vOp.z*1.3+vDmg.z*17.);
          // burnt-out shell: sooty grey steel with rust and ash, still lit by the sun so the wreck keeps its shape
          vec3 char_=mix(S3(0.13,0.12,0.115),S3(0.34,0.33,0.31),bn);
          char_=mix(char_,S3(0.40,0.20,0.10),smoothstep(0.50,0.72,fbm(vOp.zy*3.1+vDmg.z*7.))*0.6);
          if(part==1) char_=S3(0.012,0.012,0.012);              // the glass is going: dark openings
          if(part==2) char_*=0.5;
          float bk=clamp(burn*1.3-bn*0.3,0.,1.);
          c=mix(c,char_,bk);
          sRough=mix(sRough,0.95,burn); sGloss*=1.-bk;
          sEmis+=S3(1.0,0.33,0.07)*vDmg.w*smoothstep(0.66,0.84,bn)*0.8;
          if(!gl_FrontFacing){ c=S3(0.030,0.028,0.026)*(0.7+0.8*bn); sRough=1.; sGloss=0.; sEmis*=0.3; }   // inside of the shell
          diffuseColor.rgb=c;
        }`
      )
      .replace('#include <roughnessmap_fragment>', 'float nvar=length(fwidth(normalize(vNormal))); float roughnessFactor = clamp(sRough+nvar*0.9,0.,1.);   // no sparkle on tight curves')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        {
          // dented panels facet; intact ones stay smooth
          vec3 fn=normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition)));
          normal=normalize(mix(normal,fn,smoothstep(0.04,0.40,vDmg.x)));
          vec3 Vv=normalize(vViewPosition);
          float F=(0.09+0.91*pow(1.-max(dot(normal,Vv),0.),5.))*(1.-smoothstep(0.35,1.0,nvar));
          totalEmissiveRadiance+=sEmis+vehEnv(inverseTransformDirection(reflect(-Vv,normal),viewMatrix))*F*max(sGloss,0.);
        }`
      );
  };
  mat.customProgramCacheKey = () => 'veh6';
  return mat;
}

// ---- trees ------------------------------------------------------------------------------------
// One material for bark and leaves. Leaf cards are cut into clumps of leaf shapes (alpha to coverage, so the edges
// stay smooth under MSAA), lit with the crown's rounded normal on both faces, and sway a little in the wind. The
// matching depth material cuts the same shapes, which gives the crown a dappled shadow.
const LEAF_VERT_PARS = /* glsl */ `
  attribute vec3 aLeaf; attribute vec2 aLuv; attribute vec3 aFn; uniform float uTime;
  flat varying vec3 vLeaf; varying vec2 vLuv; varying vec3 vOp; varying float vEdge;
  vec3 treeSway(vec3 p){
    #ifdef USE_INSTANCING
      vec3 ip=instanceMatrix[3].xyz;
    #else
      vec3 ip=vec3(0.);
    #endif
    float ph=dot(ip.xz,vec2(0.13,0.17)), w=aLeaf.z;
    p.x+=w*(sin(uTime*1.1+ph)*0.034+sin(uTime*2.3+ph*1.7+p.y)*0.014);
    p.z+=w*(cos(uTime*0.9+ph*1.3)*0.028+sin(uTime*2.9+ph+p.x*1.3)*0.010);
    p.y+=aLeaf.x*0.014*sin(uTime*3.1+aLeaf.y*40.+ph);
    return p;
  }`;
const LEAF_VERT = /* glsl */ `
  vLeaf=aLeaf; vLuv=aLuv; vOp=position; vEdge=1.;
  transformed=treeSway(transformed);`;
const LEAF_FRAG_PARS = /* glsl */ `
  flat varying vec3 vLeaf; varying vec2 vLuv; varying vec3 vOp; varying float vEdge;
  float lfSel=0.5, lfRib=0., lfEdge=1.;
  float lfH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
  float lfN(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    float a=lfH(i.xz+i.y*17.),b=lfH(i.xz+vec2(1,0)+i.y*17.),c=lfH(i.xz+vec2(0,1)+i.y*17.),d=lfH(i.xz+vec2(1,1)+i.y*17.);
    float e=lfH(i.xz+(i.y+1.)*17.),g=lfH(i.xz+vec2(1,0)+(i.y+1.)*17.),h=lfH(i.xz+vec2(0,1)+(i.y+1.)*17.),k=lfH(i.xz+vec2(1,1)+(i.y+1.)*17.);
    return mix(mix(mix(a,b,f.x),mix(c,d,f.x),f.z),mix(mix(e,g,f.x),mix(h,k,f.x),f.z),f.y);}
  // coverage of the leaf clump on a card
  float leafMask(){
    vec2 uv=vLuv; float px=max(length(dFdx(uv)),length(dFdy(uv)))+1e-5, a=0.;
    for(int L=0;L<2;L++){
      float n=L==0?3.:4.;
      vec2 p=uv*n, c=floor(p), f=fract(p)-.5;
      float h=lfH(c+vLeaf.y*37.+float(L)*11.);
      float ang=h*6.283+vLeaf.y*5.;
      vec2 d=vec2(cos(ang),sin(ang));
      vec2 q=vec2(dot(f,d),dot(f,vec2(-d.y,d.x)));
      float t=clamp(q.x/0.47,-1.,1.);
      float w=0.25*(1.-t*t)*(0.62+0.38*(1.-t));                     // broad at the stem end, pointed at the tip
      float m=clamp(0.5-(abs(q.y)-w)/(n*px),0.,1.)*step(0.16,fract(h*7.3));
      if(m>a){a=m;lfSel=fract(h*3.7);lfRib=smoothstep(0.035,0.,abs(q.y))*smoothstep(1.,0.6,abs(t));}
    }
    // far away the leaves are smaller than a pixel: fall back to a soft clump so the crown does not thin out or shimmer
    vec2 cq=uv*2.-1.; float disc=1.-smoothstep(0.5,1.0,dot(cq,cq));
    float far=smoothstep(0.022,0.075,min(length(dFdx(uv)),length(dFdy(uv))));
    lfRib*=1.-far; lfSel=mix(lfSel,0.5,far);
    return mix(a,disc,far)*lfEdge;
  }`;
export function makeFoliageMaterial() {
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, alphaToCoverage: true });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + LEAF_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + LEAF_VERT)
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        #ifdef USE_INSTANCING
          vec3 lfF=mat3(instanceMatrix)*aFn;
        #else
          vec3 lfF=aFn;
        #endif
        vEdge=abs(dot(normalize(normalMatrix*lfF+1e-6),normalize(mvPosition.xyz)));`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n uniform vec3 uSunDir;\n' + LEAF_FRAG_PARS)
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if(vLeaf.x>0.5){
          // cards seen edge-on would smear into streaks: drop them
          lfEdge=smoothstep(0.13,0.21,vEdge);
          float a=leafMask();
          if(a<0.06) discard;
          diffuseColor.a=a;
          diffuseColor.rgb*=mix(vec3(0.72,0.84,0.66),vec3(1.24,1.14,0.80),lfSel)*(1.+0.22*lfRib);
        } else {
          float bk=lfN(vOp*vec3(22.,3.2,22.))*0.6+lfN(vOp*vec3(60.,9.,60.))*0.4;
          diffuseColor.rgb*=0.62+0.72*bk;
          diffuseColor.a=1.;
        }`
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vLeaf.x>0.5 ? 0.62+0.2*lfSel : 0.96;')
      .replace(
        '#include <normal_fragment_begin>',
        `#include <normal_fragment_begin>
        vec3 sunV=normalize((viewMatrix*vec4(uSunDir,0.)).xyz);
        normal=normalize(vNormal);                                   // same shading on both faces
        if(vLeaf.x>0.5) normal=normalize(normal+(vec3(lfSel,fract(lfSel*7.1),fract(lfSel*13.3))-.5)*0.55+sunV*0.22);`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if(vLeaf.x>0.5){
          // light through the leaves when looking towards the sun
          float thru=pow(max(dot(-normalize(vViewPosition),sunV),0.),3.);
          totalEmissiveRadiance+=diffuseColor.rgb*vec3(1.2,1.2,0.5)*thru*0.5;
        }`
      );
  };
  mat.customProgramCacheKey = () => 'foliage';
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = shared.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + LEAF_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + LEAF_VERT)
      // leaves are recorded a little deeper than they are, so the sunlit face of the crown is not speckled with
      // shadow-map-sized leaf shadows
      .replace('#include <project_vertex>', '#include <project_vertex>\n mvPosition.z-=0.6*aLeaf.x; gl_Position=projectionMatrix*mvPosition;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + LEAF_FRAG_PARS)
      .replace('#include <alphatest_fragment>', 'if(vLeaf.x>0.5 && leafMask()<0.4) discard;');
  };
  depth.customProgramCacheKey = () => 'foliageDepth';
  return { mat, depth };
}

// soft dark patch under each parked car, so it sits on the road instead of hovering over its own shadow
export function makeContactShadowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uFogDensity: shared.uFogDensity },
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vDist;
      void main(){
        vUv=uv;
        vec4 mv=viewMatrix*modelMatrix*instanceMatrix*vec4(position,1.);
        vDist=length(mv.xyz);
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uFogDensity; varying vec2 vUv; varying float vDist;
      void main(){
        vec2 q=abs(vUv*2.-1.)-vec2(0.48,0.64);
        float d=length(max(q,0.))+min(max(q.x,q.y),0.);
        float a=1.-smoothstep(-0.20,0.34,d);
        gl_FragColor=vec4(0.,0.,0.,a*a*0.66*exp(-uFogDensity*uFogDensity*vDist*vDist));
      }`,
  });
}

// ---- particles (instanced billboards) ----------------------------------------------------------
// Rubble heaps: instance colour gives the masonry colour; world-space noise breaks it into dust, crumbs and bits,
// and the rim is eaten away so the heap has a ragged edge instead of a circle.
export function makeMoundMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1.0, metalness: 0 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying float vHt;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHt=position.y; vWp=(modelMatrix*instanceMatrix*vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vWp; varying float vHt;\n' + NOISE)
      .replace('#include <map_fragment>', `{
        vec2 q=vWp.xz;
        float rag=vnoise(q*2.3)*0.6+vnoise(q*6.1)*0.4;
        if(vHt<0.30*rag) discard;
        float n=fbm(q*1.6), f=vnoise(q*11.), g=vnoise(q*31.+7.);
        vec3 dust=vec3(0.36,0.31,0.25);
        vec3 c=mix(dust,diffuseColor.rgb,0.35+0.5*smoothstep(0.35,0.7,n));
        c*=0.72+0.5*f;                                   // lumps
        c=mix(c,c*0.45,smoothstep(0.70,0.80,g));          // dark gaps between bits
        c=mix(c,vec3(0.50,0.46,0.40),smoothstep(0.80,0.88,vnoise(q*19.+3.))*0.7);   // pale mortar crumbs
        c=mix(dust*1.15,c,smoothstep(0.0,0.45,vHt));      // the skirt is mostly dust
        diffuseColor.rgb=c;
      }`);
  };
  return mat;
}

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
      varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vDist; varying float vKind; varying vec3 vL; varying float vAge;
      void main(){
        vUv=uv; vCol=iCol; vSeed=fract(iPar.z); vKind=floor(iPar.z);
        vec4 mv=viewMatrix*vec4(iPos,1.0);
        float c=cos(iPar.y), s=sin(iPar.y);
        vec3 lv=(viewMatrix*vec4(uSunDir,0.0)).xyz;
        vL=vec3(lv.xy*mat2(c,-s,s,c),lv.z);          // sun direction in the rotated billboard's frame
        #ifdef ADDITIVE
        float asp=1.0; vAge=iPar.w;
        #else
        float asp=iPar.w; vAge=0.0;
        #endif
        vec2 o=mat2(c,-s,s,c)*(position.xy*vec2(1.0,asp))*iPar.x;
        mv.xy+=o; vDist=-mv.z;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader:
      NOISE + FOGFN + /* glsl */ `
      varying vec2 vUv; varying vec4 vCol; varying float vSeed; varying float vDist; varying float vKind; varying vec3 vL; varying float vAge;
      void main(){
        vec2 q=vUv-0.5; float r=length(q)*2.0;
        float a; float lum=1.0; vec3 lit=vec3(0.0);
        float core=1.0;
        if(vKind>0.5){
          // hard chip (glass shard / pebble): an uneven sliver that glints as it tumbles through the sun
          a=step(abs(q.x)*(1.2+vSeed*1.6)+q.y,0.40)*step(-0.40*(0.45+0.55*fract(vSeed*7.)),q.y);
          lum=0.55+1.7*pow(max(normalize(vL).x,0.),8.);
        }
        else {
          float n=vnoise(vUv*3.5+vSeed*37.)*0.6+vnoise(vUv*8.+vSeed*11.)*0.4;
          #ifdef ADDITIVE
          // a lumpy ball of flame that rolls as it rises and is eaten away from the outside as it burns out
          float fb=vnoise(vUv*3.2+vSeed*37.+vec2(0.,vAge*1.3))*0.6+vnoise(vUv*7.5+vSeed*11.-vec2(0.,vAge*2.))*0.4;
          float body=(1.-r)+(fb-0.5)*0.85;
          float er=mix(0.10,0.60,vAge*vAge);
          a=smoothstep(er,er+0.20,body)*smoothstep(1.0,0.8,r);
          core=smoothstep(er+0.20,er+0.70,body);                         // white-hot heart, deep orange rim
          #else
          float n2=vnoise(vUv*1.9+vSeed*71.);
          a=smoothstep(0.98,0.30,r+(n-0.5)*1.0+(n2-0.5)*0.7)*smoothstep(1.0,0.62,r);     // ragged, lobed outline
            // billowing volume: a lumpy sphere normal, lit by the sun with a soft wrap and darker hollows
            vec2 gq=q*2.0+(vec2(vnoise(vUv*4.5+vSeed*91.),vnoise(vUv*4.5+vSeed*53.+7.))-0.5)*0.9;
            vec3 nn=normalize(vec3(gq,sqrt(max(1.0-dot(gq,gq),0.04))));
            float wrap=dot(nn,normalize(vL))*0.5+0.5;
            lum=wrap*wrap; lit=vec3(1.0,0.80,0.58)*0.10*lum*lum; lum=mix(0.40,1.20,lum)*(0.74+0.52*n);
          #endif
        }
        a*=vCol.a;
        if(vKind<0.5) a*=smoothstep(1.0,9.0,vDist);        // soft puffs thin out near the lens instead of filling the frame
        if(a<0.003) discard;
        vec3 c=vCol.rgb*lum+lit;
        #ifdef ADDITIVE
          // white-hot heart through orange to a dull red skin, reddening as the ball burns out
          if(vKind<0.5) c*=mix(mix(vec3(0.30,0.06,0.015),vec3(1.05,0.42,0.09),smoothstep(0.0,0.4,core)),vec3(1.55,1.38,1.0),smoothstep(0.35,1.0,core))*mix(vec3(1.0),vec3(0.85,0.5,0.32),vAge);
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
