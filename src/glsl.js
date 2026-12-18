// Shared GLSL snippets (all procedural: no image textures anywhere).
export const NOISE = /* glsl */ `
#define S3(r,g,b) pow(vec3(r,g,b), vec3(2.2))
float hash11(float p){p=fract(p*.1031);p*=p+33.33;p*=p+p;return fract(p);}
float hash21(vec2 p){vec3 p3=fract(vec3(p.xyx)*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
vec2 hash22(vec2 p){vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));p3+=dot(p3,p3.yzx+33.33);return fract((p3.xx+p3.yz)*p3.zy);}
float hash31(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x),mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vnoise(p);p=p*2.03+vec2(17.1,9.7);a*=.5;}return s;}
// distance to the nearest Voronoi cell border: a network of straight-ish fracture lines
float crackV(vec2 p){
  vec2 ip=floor(p), fp=fract(p); float d1=8., d2=8.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 o=vec2(float(i),float(j)); vec2 r=o+hash22(ip+o)-fp; float d=dot(r,r);
    if(d<d1){ d2=d1; d1=d; } else if(d<d2) d2=d;
  }
  return sqrt(d2)-sqrt(d1);
}
`;

// Golden-hour West Texas sky. uSunDir points toward the sun, uHaze is the dusty horizon/fog colour.
export const SKYFN = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uHaze;
vec3 skyCol(vec3 d){
  float t=clamp(d.y,0.,1.);
  vec3 zen=S3(0.34,0.42,0.56), mid=S3(0.70,0.68,0.66), hor=S3(1.0,0.79,0.55);
  vec3 c=mix(hor,mid,smoothstep(0.0,0.30,t));
  c=mix(c,zen,smoothstep(0.16,0.85,t));
  float sd=max(dot(d,uSunDir),0.);
  c+=S3(1.0,0.74,0.44)*(pow(sd,6.)*0.46+pow(sd,2.)*0.10)*(1.-0.8*t);
  c+=S3(1.0,0.82,0.55)*pow(sd,48.)*0.9;
  c=mix(c,uHaze,smoothstep(0.16,0.0,d.y));
  // far mesas along the horizon: flat tops, a shade bluer and darker than the haze
  float az=atan(d.x,d.z);
  float mm=sin(az*2.3+0.7)*0.5+sin(az*5.1+2.0)*0.3+sin(az*11.7)*0.2;
  float ridge=0.004+0.013*smoothstep(-0.1,0.35,mm)+0.0025*sin(az*37.)+0.001*sin(az*113.);
  c=mix(c,uHaze*vec3(0.70,0.74,0.82),smoothstep(ridge+0.0012,ridge-0.0012,d.y)*0.8*step(-0.02,d.y));
  return c;
}
`;

export const FOGFN = /* glsl */ `
uniform vec3 uFogColor;
uniform float uFogDensity;
vec3 applyFog(vec3 c, float dist){
  float f=1.-exp(-uFogDensity*uFogDensity*dist*dist);
  return mix(c,uFogColor,f);
}
`;

// Derivative-based bump (same maths as three's bumpmap chunk) usable with procedural heights.
export const BUMPFN = /* glsl */ `
vec3 perturbBump(vec3 surf_pos, vec3 surf_norm, vec2 dHdxy, float faceDir){
  vec3 vSigmaX=dFdx(surf_pos), vSigmaY=dFdy(surf_pos);
  float px=0.8*max(length(vSigmaX),length(vSigmaY)); dHdxy=clamp(dHdxy,vec2(-px),vec2(px));
  vec3 R1=cross(vSigmaY,surf_norm), R2=cross(surf_norm,vSigmaX);
  float fDet=dot(vSigmaX,R1)*faceDir;
  vec3 vGrad=sign(fDet)*(dHdxy.x*R1+dHdxy.y*R2);
  return normalize(abs(fDet)*surf_norm-vGrad);
}
`;

// ------------------------------------------------------------------------------------------
// Destructible building segments: one instanced unit box, shaded per "kind".
// ------------------------------------------------------------------------------------------
export const SEG_VERT_PARS = /* glsl */ `
attribute vec4 aInfo;   // kind, style, flags, seed
attribute vec4 aUV;     // u offset along wall, base height, damage, spare
attribute vec4 aWin;    // window: centre u, sill v, half width, height (panel-local metres)
attribute vec3 aTint;
attribute vec4 aSub;    // part of a holed wall panel: left, bottom within the panel, panel width, height
attribute vec4 aHole;   // blast hole: centre (panel metres), radius of the hole (0: scorch only), floor(scorch radius*8) + shape seed
flat varying vec4 vSub; flat varying vec4 vHole;
varying vec3 vLp; varying vec3 vLn; varying vec4 vSz; flat varying vec4 vInfo; flat varying vec4 vUVo; flat varying vec4 vWin; flat varying vec3 vTint; varying vec3 vCamL;
float segHash(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
`;
export const SEG_VERT = /* glsl */ `
{
  vec3 sz=max(vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz)),vec3(1e-5));
  int kd=int(aInfo.x+0.5);
  if(kd==4||kd==5){
    // irregular rubble: jitter the 8 box corners per instance (texturing keeps the straight, unjittered frame)
    vec3 j=vec3(segHash(position*7.3+aInfo.w*19.),segHash(position*5.1+aInfo.w*31.+3.),segHash(position*9.7+aInfo.w*7.+5.))-0.5;
    transformed+=j*0.42;
  }
  vSz=vec4(sz,0.); vLp=((kd==4||kd==5)?position:transformed)*sz; vLn=normal; vInfo=aInfo; vUVo=aUV; vWin=aWin; vTint=aTint; vSub=aSub; vHole=aHole;
  mat3 Rm=mat3(instanceMatrix[0].xyz/sz.x,instanceMatrix[1].xyz/sz.y,instanceMatrix[2].xyz/sz.z);
  vCamL=(cameraPosition-instanceMatrix[3].xyz)*Rm;
  vSz.w=dot(vec3(Rm[0].y,Rm[1].y,Rm[2].y),normal);   // how far this face points up in the world
}
`;

export const SEG_FRAG_PARS = /* glsl */ `
varying vec3 vLp; varying vec3 vLn; varying vec4 vSz; flat varying vec4 vInfo; flat varying vec4 vUVo; flat varying vec4 vWin; flat varying vec3 vTint; varying vec3 vCamL;
flat varying vec4 vSub; flat varying vec4 vHole;
uniform float uTime;
uniform sampler2D uSignTex;
uniform sampler2D uGhostTex;
vec3 sAlbedo; float sRough; float sBump; vec3 sEmis; float sAO;
float gPk,gPd;   // wall: a bullet strike near this fragment, and how far away it is
vec2 gPS; float gHK;   // wall: size of the whole panel this fragment belongs to; how scorched it is by the nearest blast hole, 0..1

bool fb(float f,float bit){return mod(floor(f/bit+0.001),2.0)>0.5;}
// lettering from the sign sheet: row 0..127, u across the row, v up it. Rows 0..63 are in the red channel and
// rows 64..127 lie over them in the green one.
float signTxt(float row,float u,float v){
  float ch=step(63.5,row); row-=64.*ch;
  float c=step(31.5,row); float r=row-32.*c;
  vec4 t=texture2D(uSignTex,vec2(0.125+c*0.375+clamp(u,0.,1.)*0.375,1.-(r+1.-clamp(v,0.03,0.97))*0.03125),-0.75);   // a sharper level than the default: thin strokes must not fade out across the street
  return mix(t.r,t.g,ch)*step(0.,u)*step(u,1.)*step(0.,v)*step(v,1.);
}
// the colours a shop paints its board in, by the row its name is on
void signPal(float row,out vec3 board,out vec3 ink){
  float k=mod(row*5.+3.,8.);
  if(k<1.){board=S3(0.10,0.22,0.15);ink=S3(0.92,0.80,0.42);}
  else if(k<2.){board=S3(0.85,0.80,0.66);ink=S3(0.10,0.09,0.08);}
  else if(k<3.){board=S3(0.42,0.08,0.07);ink=S3(0.94,0.90,0.80);}
  else if(k<4.){board=S3(0.07,0.07,0.08);ink=S3(0.90,0.78,0.40);}
  else if(k<5.){board=S3(0.09,0.15,0.30);ink=S3(0.92,0.92,0.88);}
  else if(k<6.){board=S3(0.90,0.88,0.82);ink=S3(0.40,0.04,0.04);}
  else if(k<7.){board=S3(0.30,0.20,0.12);ink=S3(0.93,0.86,0.66);}
  else {board=S3(0.16,0.28,0.30);ink=S3(0.94,0.92,0.84);}
}
float det2(vec2 p){vec2 q=p/vec2(0.22,0.078);vec2 fw=fwidth(q);return 1.0-smoothstep(0.10,0.42,max(fw.x,fw.y));}
// 1 while a periodic pattern (phase in cycles) is resolvable, fading to 0 before it can alias into moire
float aaf(float ph){return 1.0-smoothstep(0.14,0.38,fwidth(ph));}
float detN(vec2 p,float scale){vec2 fw=fwidth(p*scale);return 1.0-smoothstep(0.25,0.9,max(fw.x,fw.y));}

vec3 brickTex(vec2 p,vec3 base,float seed,float dt,out float h){
  vec2 q=p/vec2(0.22,0.078);
  float row=floor(q.y); q.x+=0.5*mod(row,2.0);
  vec2 id=floor(q), f=fract(q);
  float r1=hash21(id+seed*37.), r2=hash21(id*1.7+3.1+seed*11.);
  vec2 bw=fwidth(p/vec2(0.22,0.078));
  float ex=max(0.04,bw.x*1.2), ey=max(0.11,bw.y*1.2);
  float mx=smoothstep(0.,ex,f.x)*smoothstep(0.,ex,1.-f.x);
  float my=smoothstep(0.,ey,f.y)*smoothstep(0.,ey,1.-f.y);
  float m=mx*my;
  vec3 bc=base*(0.70+0.55*r1);
  bc=mix(bc,bc*vec3(0.52,0.48,0.52),step(0.89,r2));
  bc=mix(bc,bc*vec3(1.28,1.14,1.0),step(r2,0.07));
  float grain=vnoise(p*83.)*0.5+vnoise(p*29.)*0.5;
  bc*=0.86+0.28*grain;
  vec3 mortar=S3(0.63,0.59,0.52)*(0.85+0.3*vnoise(p*37.));
  vec3 detailed=mix(mortar,bc,m);
  vec3 avg=mix(mortar,base*0.97,0.80);
  h=m*(0.007+0.003*grain)*dt;
  return mix(avg,detailed,dt);
}
vec3 limestone(vec2 p,float seed){
  float n=fbm(p*1.7+seed*9.);
  vec3 c=mix(S3(0.69,0.64,0.54),S3(0.86,0.81,0.70),n);
  // up close the stone shows its grain and a scatter of small pits; both fade out before they can shimmer
  float fine=detN(p,110.);
  c*=1.+0.10*(vnoise(p*110.)-0.5)*fine-0.16*smoothstep(0.80,0.92,vnoise(p*61.+seed*3.))*detN(p,61.);
  return c*(0.92+0.12*vnoise(p*26.));
}
vec3 concreteTex(vec2 p){
  float n=fbm(p*1.3);
  vec3 c=mix(S3(0.50,0.49,0.46),S3(0.68,0.66,0.61),n);
  c*=0.9+0.16*vnoise(p*40.);
  c*=1.+0.12*(vnoise(p*130.)-0.5)*detN(p,130.)-0.14*smoothstep(0.82,0.93,vnoise(p*71.))*detN(p,71.);   // fine grit and air holes, close up only
  return c;
}
vec3 accentCol(float s){
  float k=floor(fract(s*5.37)*6.0);
  // painted trim: kept light enough that it still shows colour on the shaded side of the street
  if(k<0.5) return S3(0.20,0.40,0.31);
  if(k<1.5) return S3(0.52,0.17,0.14);
  if(k<2.5) return S3(0.20,0.30,0.47);
  if(k<3.5) return S3(0.30,0.29,0.28);
  if(k<4.5) return S3(0.22,0.46,0.47);
  return S3(0.62,0.45,0.19);
}
// signed distance to the outline of this part's blast hole: a wobbly circle (mirrored by holeEdge in segs.js)
float holeSD(vec2 p){
  vec2 d=p-vHole.xy; float a=atan(d.y,d.x); float s=fract(vHole.w);
  return length(d)-vHole.z*(0.88+0.14*sin(3.*a+s*6.283)+0.10*sin(5.*a+s*17.)+0.06*sin(9.*a+s*29.));
}
// Everything missing from a wall panel at p (panel metres): the blast hole cut in it, and, once the panel has broken
// loose, a ragged margin all round, so a falling length of wall has torn brick edges instead of ruled ones.
bool gHoleOn; float gTM; vec2 gTO; vec2 gTS; float gTSeed;
float voidSD(vec2 p){
  float d=1e3;
  if(gHoleOn) d=holeSD(p);
  if(gTM>0.){ vec2 q=p-gTO; float e=min(min(q.x,gTS.x-q.x),min(q.y,gTS.y-q.y)); if(e<gTM) d=min(d,e-gTM*(0.10+0.90*vnoise(p*1.9+gTSeed))); }
  return d;
}
float winSD(vec2 p,float arch){
  float cx=vWin.x,y0=vWin.y,hw=vWin.z,wh=vWin.w;
  vec2 q=vec2(abs(p.x-cx),p.y-y0);
  if(arch<0.5) return max(q.x-hw,max(-q.y,q.y-wh));
  float rise=arch<1.5?hw*0.38:hw;
  float spring=wh-rise;
  float R=(hw*hw+rise*rise)/(2.*rise);
  float dc=length(q-vec2(0.,wh-R))-R;
  float dbox=max(q.x-hw,max(-q.y,q.y-spring));
  float dtop=max(dc,max(q.x-hw,spring-q.y));
  return min(dbox,dtop);
}
// pseudo lettering for shop fascias
float fauxText(vec2 p,float seed){
  // p.x in glyph cells, p.y in 0..1 of line height
  float cell=floor(p.x);
  float word=hash21(vec2(floor(cell/7.),seed*91.));
  float on=step(0.28,hash21(vec2(cell,seed*53.)))*step(0.2,word);
  vec2 f=vec2(fract(p.x),p.y);
  float inside=step(0.16,f.x)*step(f.x,0.84)*step(0.,f.y)*step(f.y,1.);
  vec2 sub=floor(vec2((f.x-0.16)/0.68*3.,f.y*5.));
  float g=step(0.38,hash21(sub+cell*7.3+seed*17.));
  g=max(g,step(sub.x,0.5));
  return on*inside*g;
}

void wallFront(vec2 uv,vec2 g,vec3 vdir){
  float w=gPS.x,h=gPS.y; float fl=vInfo.z; float seed=vInfo.w; int style=int(vInfo.y+0.5);
  bool hasWin=fb(fl,1.); float arch=mod(floor(fl/2.+0.001),4.);
  bool store=fb(fl,8.),top=fb(fl,16.),belt=fb(fl,32.),party=fb(fl,64.),groundF=fb(fl,128.);
  vec3 accent=accentCol(seed);
  float sd=hasWin?winSD(uv,arch):10.;
  if(sd<0.){
    vec2 p2=uv-vdir.xy/max(abs(vdir.z),0.05)*0.20;
    if(winSD(p2,arch)<0.) discard;
    vec3 rc=store?accent*0.75:((style==1||style==2)?limestone(uv,seed)*0.8:vTint*0.7);
    sAlbedo=rc*(0.8+0.2*vnoise(uv*23.)); sAO=0.55; sRough=0.9; sBump=0.; return;
  }
  float dt=det2(g);
  float bh=0.; float bump=0.;
  vec3 trim=limestone(g,seed);
  vec3 col;
  float cx=vWin.x,yb=vWin.y,hw=vWin.z,wh=vWin.w;
  float ax=abs(uv.x-cx);
  float t=h-uv.y;
  if(style==1){
    // ---- art-deco mid-century tower: buff brick infill, limestone piers, terracotta spandrels
    col=brickTex(g,vTint,seed,dt,bh); bump=bh;
    if(groundF){
      vec2 a=g/vec2(0.92,0.46); a.x+=0.5*mod(floor(a.y),2.);
      vec2 af=fract(a); float j=mix(1.,smoothstep(0.,0.03,af.x)*smoothstep(0.,0.05,af.y),detN(a,1.));
      col=trim*(0.80+0.2*j); bump=0.01*j;
    }
    if(hasWin&&!groundF){
      float sp=step(ax,hw)*step(uv.y,yb-0.06)*step(0.14,uv.y);
      float ch=mix(0.5,abs(fract((uv.y+ax*0.8)/0.30)-0.5)*2.,aaf((uv.y+ax*0.8)/0.30));
      // spandrel panels differ from tower to tower: terracotta, verdigris copper, cast stone or dark bronze,
      // with or without the medallion
      float sv=fract(seed*13.7);
      vec3 tA=S3(0.47,0.23,0.15), tB=S3(0.70,0.40,0.25), mC=S3(0.80,0.70,0.45);
      if(sv<0.24){ tA=S3(0.19,0.30,0.27); tB=S3(0.35,0.48,0.42); mC=S3(0.62,0.66,0.52); }
      else if(sv<0.44){ tA=S3(0.52,0.47,0.39); tB=S3(0.72,0.67,0.56); mC=S3(0.58,0.52,0.42); }
      else if(sv<0.58){ tA=S3(0.15,0.14,0.14); tB=S3(0.30,0.27,0.24); mC=S3(0.62,0.50,0.30); }
      vec3 tc=mix(mix(tA,tB,0.45),tB,smoothstep(0.15,0.85,ch));   // a shallow moulded chevron, not a painted zigzag
      tc*=0.88+0.2*vnoise(uv*30.);
      float med=smoothstep(0.24,0.20,length(vec2(ax,uv.y-yb*0.5)))*step(0.35,fract(seed*7.9));
      tc=mix(tc,mC,med*0.8);
      col=mix(col,tc,sp); bump=mix(bump,0.012*ch+0.02*med,sp);
      float lin=step(ax,hw+0.05)*step(yb+wh,uv.y)*step(uv.y,yb+wh+0.22);
      float sil=step(ax,hw+0.05)*step(yb-0.07,uv.y)*step(uv.y,yb);
      col=mix(col,trim,max(lin,sil)); bump+=0.015*max(lin,sil);
    }
    float pier=max(step(uv.x,0.46),step(w-0.46,uv.x));
    float flute=cos(uv.x*48.)*aaf(uv.x*7.64);
    float stonePier=step(0.28,fract(seed*5.3));                      // some towers carry their piers up in brick
    col=mix(col,trim*(0.93+0.07*flute),pier*stonePier); bump=mix(bump,0.05+0.012*flute*stonePier,pier);
    if(top){
      float crown=step(t,1.5);
      float fin=mix(0.5,step(0.5,fract(g.x/0.62)),aaf(g.x/0.62));
      float stepb=step(t,0.9);
      vec3 cc=trim*(0.86+0.14*fin);
      cc=mix(cc,S3(0.66,0.36,0.22),step(0.9,t)*step(t,1.25)*fin);
      col=mix(col,cc,crown); bump=mix(bump,0.03*fin+0.03*stepb,crown);
    }
  } else if(style==2){
    // ---- plain painted block / stucco utilitarian building
    float n=fbm(g*1.4+seed*5.);
    col=vTint*(0.86+0.22*n);
    vec2 cb=g/vec2(0.40,0.20); cb.x+=0.5*mod(floor(cb.y),2.);
    vec2 cf=fract(cb); float cj=smoothstep(0.,0.03,cf.x)*smoothstep(0.,0.06,cf.y);
    float cdt=detN(g,5.);
    col*=mix(1.0,0.88+0.12*cj,cdt*0.8); bump=0.004*cj*cdt;
    if(hasWin){ float fr=step(sd,0.10); col=mix(col,vTint*0.66*(0.9+0.1*n),fr); bump+=0.02*fr; }
    if(top){ float cop=step(t,0.14); col=mix(col,concreteTex(g)*1.05,cop); bump+=0.02*cop; }
  } else {
    // ---- historic commercial brick (0), depot (3), theatre (4)
    col=brickTex(g,vTint,seed,dt,bh); bump=bh;
    if(party){
      float gi=floor(vUVo.w+0.5);
      vec2 su=vec2((g.x-vWin.x)/max(vWin.z,0.01),(g.y-vWin.y)/max(vWin.w,0.01));
      vec2 sgr=su*vec2(0.5,0.25);
      if(gi>0.5&&vWin.z>0.5&&su.x>0.&&su.x<1.&&su.y>0.&&su.y<1.){
        // a painted wall sign from the building's first years: a field of colour with a ruled border and lettering,
        // worn through to the brick in patches and flaked along the courses
        float gk=gi-1.;
        vec2 tuv=vec2((mod(gk,2.)+su.x)*0.5,1.-(floor(gk*0.5)+1.-su.y)*0.25);
        float ink=textureGrad(uGhostTex,tuv,dFdx(sgr),dFdy(sgr)).r;
        float pk=fract(seed*5.3+gi*0.31);
        vec3 field=pk<0.3?S3(0.86,0.82,0.70):pk<0.55?S3(0.10,0.10,0.11):pk<0.8?S3(0.46,0.13,0.10):S3(0.10,0.22,0.27);
        vec3 inkc=pk<0.3?S3(0.12,0.11,0.10):pk<0.55?S3(0.88,0.84,0.72):pk<0.8?S3(0.90,0.84,0.66):S3(0.92,0.80,0.45);
        vec3 pc=mix(field,inkc,ink)*clamp(dot(col,vec3(0.333))/max(dot(vTint,vec3(0.333)),0.02),0.55,1.25);
        float wr=fbm(g*0.55+seed*17.);
        float keep=(0.34+0.44*smoothstep(0.25,0.7,wr))*(0.72+0.28*step(0.3,vnoise(g*vec2(7.,13.)+seed*3.)));
        col=mix(col,pc,keep);
      } else {
        // elsewhere, patches of old whitewash
        float gs=smoothstep(0.52,0.62,fbm(g*0.09+seed*40.))*step(0.5,fract(seed*3.3));
        col=mix(col,mix(col,S3(0.80,0.76,0.66),0.42),gs*(0.6+0.4*vnoise(g*3.)));
      }
    }
    if(hasWin&&!store){
      float useStone=step(0.42,fract(seed*7.31));
      if(style!=0) useStone=1.;
      vec3 hc=mix(vTint*0.60,trim,useStone);
      float sill=step(ax,hw+0.14)*step(yb-0.15,uv.y)*step(uv.y,yb);
      float head;
      if(arch<0.5){
        head=step(ax,hw+0.17)*step(yb+wh,uv.y)*step(uv.y,yb+wh+0.25);
        float vj=step(0.12,fract(uv.x/0.115)); hc*=0.8+0.2*vj;
      } else {
        float rise=arch<1.5?hw*0.38:hw;
        head=step(sd,0.19)*step(yb+wh-rise-0.03,uv.y);
        float ang=atan(uv.x-cx,uv.y-(yb+wh-rise)); float vj=step(0.14,fract(ang*3.2)); hc*=0.8+0.2*vj;
      }
      float key=(arch>0.5)?step(ax,0.10+0.05*max(uv.y-(yb+wh),0.))*step(yb+wh-0.05,uv.y)*step(uv.y,yb+wh+0.32):0.;
      col=mix(col,trim,sill); bump+=0.03*sill;
      col=mix(col,hc,head); bump+=0.014*head;
      col=mix(col,trim*1.06,key); bump+=0.03*key;
      if(style==3){ float wt=step(uv.y,yb-0.15)*step(yb-0.32,uv.y); col=mix(col,trim,wt); bump+=0.02*wt; }
    }
    if(belt&&!party){ float bl=step(uv.y,0.2); col=mix(col,trim,bl); bump+=0.022*bl; }   // blind walls are plain brick: the stone belt stops at the corner
    if(style==3&&groundF){ float wt=step(uv.y,0.75); col=mix(col,trim*0.92,wt); bump+=0.02*wt; }
    if(store){
      // cast-iron storefront: piers, bulkhead, signboard fascia with lettering
      float above=step(yb+wh,uv.y);
      float fas=step(yb+wh+0.08,uv.y)*step(uv.y,yb+wh+0.82);
      float below=step(uv.y,yb);
      float side=step(hw,ax)*(1.-above)*(1.-below);
      vec3 paint=accent*(0.85+0.3*vnoise(uv*9.+seed));
      float pan=smoothstep(0.0,0.03,abs(fract(uv.x/0.9)-0.5)-0.08)*step(0.1,uv.y)*step(uv.y,yb-0.1);
      col=mix(col,paint*(0.7+0.3*pan),below); bump=mix(bump,0.012*pan,below);
      float fl2=cos(uv.x*70.)*aaf(uv.x*11.14);
      col=mix(col,paint*(0.9+0.1*fl2),side); bump=mix(bump,0.02+0.006*fl2,side);
      // the frieze over the window: a painted signboard, letters fixed to the wall, a plain board (the name is on a
      // hanging sign) or nothing at all; the name row and the manner are chosen per shop when the building is made
      float w0=floor(vUVo.w+0.5); float sv=floor(w0/128.+0.001); float srow=w0-sv*128.;
      vec3 board,ink; signPal(srow,board,ink);
      float sw=max(w-0.3,1.0); float sth=min(sv>0.5?0.58:0.5,sw/6.4);
      float sx=(uv.x-0.5*(w-sw))/sw; float ty=(uv.y-(yb+wh+0.45-0.5*sth))/sth;
      vec2 sgr=vec2(sx*0.75,ty*0.03125);
      float sch=step(63.5,srow); float srr=srow-64.*sch; float scol=step(31.5,srr); float sr=srr-32.*scol;
      vec4 txq=textureGrad(uSignTex,vec2(0.125+scol*0.375+clamp(sx,0.,1.)*0.375,1.-(sr+1.-clamp(ty,0.03,0.97))*0.03125),dFdx(sgr)*0.5,dFdy(sgr)); float txt=mix(txq.r,txq.g,sch)*step(0.,ty)*step(ty,1.)*step(0.,sx)*step(sx,1.);
      if(sv<0.5||abs(sv-2.)<0.5){
        float brd=step(uv.y,yb+wh+0.13)+step(yb+wh+0.77,uv.y);
        vec3 fc=mix(board*(0.9+0.2*vnoise(uv*vec2(3.,40.)+seed)),ink,max(txt*step(sv,0.5),brd*0.6));
        col=mix(col,fc,fas); bump=mix(bump,0.02,fas);
      } else if(sv<1.5){
        // separate letters standing off the wall, with the shadow they throw on it
        vec4 shq=textureGrad(uSignTex,vec2(0.125+scol*0.375+clamp(sx-0.004,0.,1.)*0.375,1.-(sr+1.-clamp(ty+0.09,0.03,0.97))*0.03125),dFdx(sgr)*0.5,dFdy(sgr)); float sh2=mix(shq.r,shq.g,sch)*step(0.,sx)*step(sx,1.);
        vec3 lc=dot(col,vec3(0.333))>0.16?S3(0.10,0.09,0.08):S3(0.90,0.86,0.76);
        col=mix(col,col*0.6,sh2*fas*0.7);
        col=mix(col,lc,txt*fas); bump=mix(bump,0.03,txt*fas);
      }
      float lin=above*(1.-fas)*step(uv.y,yb+wh+0.08);
      col=mix(col,trim*0.8,lin);
    }
    if(top){
      float cop=step(t,0.13);
      float corb=step(0.72,t)*step(t,1.26);
      float c1=step(0.5,fract(g.x/0.46));
      float rowz=t<0.96?1.:c1;
      col*=mix(1.0,mix(0.5,1.05,rowz),corb); bump+=0.035*rowz*corb;
      float sc=step(1.26,t)*step(t,1.42);
      col=mix(col,trim,max(cop,sc)); bump+=0.025*max(cop,sc);
      if(style==4){
        float fr=step(1.5,t)*step(t,2.1);
        vec2 dp=vec2(fract(g.x/0.6)-0.5,(t-1.8)/0.6);
        float dia=step(abs(dp.x)+abs(dp.y),0.36);
        col=mix(col,mix(S3(0.20,0.42,0.40),S3(0.86,0.72,0.34),dia),fr); bump+=0.02*dia*fr;
      }
    }
  }
  // ---- weathering shared by all styles
  float gr=fbm(g*0.28+seed*20.);
  col*=mix(0.76,1.10,gr);
  float streak=fbm(vec2(g.x*2.6,g.y*0.22)+seed*7.);
  col*=mix(1.0,0.80,smoothstep(0.52,0.82,streak));
  col*=mix(0.74,1.0,smoothstep(0.0,1.2,g.y));
  if(hasWin){
    col*=mix(0.80,1.0,smoothstep(0.0,0.16,sd));                               // contact shade around the opening
    if(!store){
      float under=step(ax,hw+0.12)*step(uv.y,yb-0.13)*smoothstep(yb-0.95,yb-0.13,uv.y);
      float run=0.45+0.55*vnoise(vec2(g.x*11.,g.y*0.8)+seed*3.);
      col*=1.-0.26*under*run;                                                  // dirt washed down from the sill
    }
  }
  if(top&&style!=1&&style!=2) col*=mix(0.70,1.0,smoothstep(1.42,2.25,t)+step(t,1.42));  // shade under the cornice
  sAlbedo=col; sBump=bump; sRough=0.9;
}

void wallBack(vec2 uv,vec3 vdir){
  float fl=vInfo.z; bool hasWin=fb(fl,1.); float arch=mod(floor(fl/2.+0.001),4.);
  if(hasWin&&winSD(uv,arch)<0.){
    vec2 p2=uv-vdir.xy/max(abs(vdir.z),0.05)*0.16;
    if(winSD(p2,arch)<0.) discard;
    sAlbedo=S3(0.46,0.42,0.35); sAO=0.5; return;
  }
  vec3 pl=mix(S3(0.46,0.43,0.36),S3(0.58,0.54,0.46),fbm(uv*1.1+vInfo.w*30.));
  float lath=step(0.82,fbm(uv*0.7+vInfo.w*7.)); pl=mix(pl,S3(0.34,0.27,0.20)*(0.8+0.2*step(0.5,fract(uv.y/0.09))),lath*0.8);
  pl*=0.9+0.12*vnoise(uv*31.);
  pl=mix(pl,S3(0.25,0.18,0.12),step(uv.y,0.16));
  sAlbedo=pl; sAO=0.68; sRough=0.95;
}

// distance from a point on a rubble face to that face's nearest edge
float rubbleEdge(vec3 lp,vec3 sz,vec3 n){
  vec3 d=0.5*sz-abs(lp);
  return abs(n.x)>0.5?min(d.y,d.z):(abs(n.y)>0.5?min(d.x,d.z):min(d.x,d.y));
}
void segSurface(){
  int kind=int(vInfo.x+0.5);
  vec3 lp=vLp, sz=vSz.xyz, n=vLn;
  vec3 vdir=normalize(vCamL-vLp);
  float seed=vInfo.w; float y0=vUVo.y; float dmg=vUVo.z; float fl=vInfo.z; int style=int(vInfo.y+0.5);
  sAlbedo=vec3(0.5); sRough=0.9; sBump=0.; sEmis=vec3(0.); sAO=1.; gHK=0.; gPk=0.; gPd=1e3;
  if(kind==0){
    vec2 g=vec2(vUVo.x+lp.x,y0+lp.y+sz.y*0.5);
    vec2 uv=vec2(lp.x+sz.x*0.5,lp.y+sz.y*0.5);
    gPS=sz.xy;
    if(vSub.z>0.){ uv+=vSub.xy; gPS=vSub.zw; }   // a part of a holed panel draws its crop of the whole
    bool rim=false;
    gHoleOn=false; gTM=0.;
    if(fract(vUVo.w)>0.1){ gTM=min(0.42,0.34*min(sz.x,sz.y)); gTO=uv-vec2(lp.x+sz.x*0.5,lp.y+sz.y*0.5); gTS=sz.xy; gTSeed=seed*37.; }
    float hd=1e3;
    if(vHole.w>=1.){
      float ho=floor(vHole.w)*0.125; hd=length(uv-vHole.xy);
      if(vHole.z<=0.&&ho<0.3){ gPk=1.; gPd=hd; }   // a mark this small is a bullet strike, drawn as a chip further down
      else gHK=smoothstep(ho,max(vHole.z,0.3*ho),hd);
      gHoleOn=vHole.z>0.;
    }
    if(gTM>0.||(gHoleOn&&hd<vHole.z*1.3)){
      // masonry breaks along its joints: each fragment answers for the brick (or lump of stone) it is part of
      vec2 hp;
      if(style==1||style==2) hp=uv+(vec2(vnoise(g*4.3),vnoise(g*4.3+7.))-0.5)*0.18;
      else { vec2 bq=g/vec2(0.22,0.078); float row=floor(bq.y); float off=0.5*mod(row,2.0); hp=uv+vec2((floor(bq.x+off)+0.5-off)*0.22,(row+0.5)*0.078)-g; }
      if(voidSD(hp)<0.){
        if(abs(n.z)<0.5) discard;
        // looking into the gap: through it, or at the broken edge of the wall on its far side
        vec2 sh=vdir.xy/max(abs(vdir.z),0.05)*sz.z;
        if(voidSD(hp-sh)<0.) discard;
        float ta=0.,tb=1.;
        for(int i=0;i<4;i++){ float tm=0.5*(ta+tb); if(voidSD(hp-sh*tm)<0.) ta=tm; else tb=tm; }
        vec2 cq=vec2(g.x+g.y*0.37+tb*sz.z,g.y);
        vec3 core;
        if(style==1||style==2) core=concreteTex(cq*1.7)*0.8;
        else { float hh; core=brickTex(cq,mix(S3(0.52,0.47,0.40),vTint,0.55),seed,det2(g),hh); }
        sAlbedo=core*(0.62+0.38*vnoise(cq*17.))*mix(1.0,0.5,tb); sAO=0.6; sRough=0.95; sBump=0.;
        rim=true;
      }
    }
    if(rim){}
    else if(n.z>0.5) wallFront(uv,g,vdir);
    else if(n.z<-0.5) wallBack(uv,vdir);
    else {
      vec2 q=abs(n.x)>0.5?vec2(lp.z,g.y):vec2(g.x,lp.z);
      float h; sAlbedo=brickTex(q,vTint*0.85,seed,det2(q),h); sBump=h; sAO=0.85;
    }
  } else if(kind==1){
    // ---- load-bearing pillar / pier
    if(abs(n.y)>0.5){ float h; sAlbedo=brickTex(lp.xz,vTint*0.8,seed,det2(lp.xz),h); }
    else {
      float a=abs(n.x)>0.5?lp.z:lp.x;
      float yy=lp.y+sz.y*0.5; float t=sz.y-yy;
      vec2 g=vec2(a+seed*13.,y0+yy);
      bool store=fb(fl,8.),top=fb(fl,16.),groundF=fb(fl,128.),inner=fb(fl,256.);
      vec3 trim=limestone(g,seed);
      float bump=0.; vec3 col;
      if(inner){ col=concreteTex(g*1.3)*0.95; }
      else if(style==1){
        float flute=cos(a*44.)*aaf(a*7.0);
        col=trim*(0.92+0.08*flute); bump=0.012*flute;
        if(groundF){ float j=step(0.04,fract(g.y/0.46)); col*=0.82+0.18*j; }
        if(top){ float cr=step(t,1.9); float st=step(0.5,fract(t/0.38)); col*=mix(1.,0.86+0.14*st,cr); bump+=0.03*st*cr; }
      } else if(style==2){
        col=vTint*(0.84+0.2*fbm(g*1.4));
        if(top){ float cop=step(t,0.14); col=mix(col,concreteTex(g)*1.05,cop); }
      } else {
        float bh; col=brickTex(g,vTint*0.93,seed,det2(g),bh); bump=bh;
        float quo=step(0.4,fract(seed*3.71));
        float qb=mix(0.5,step(0.5,fract(g.y/0.62)),aaf(g.y/0.62))*quo;
        float qj=smoothstep(0.,0.025,abs(fract(g.y/0.31)-0.5)*0.31);
        col=mix(col,trim*(0.8+0.2*qj),qb); bump=mix(bump,0.012*qj+0.01,qb);
        if(groundF){
          float pl=step(yy,0.62); col=mix(col,trim*0.9,pl); bump+=0.02*pl;
        }
        if(top){
          float cop=step(t,0.13); float sc=step(1.26,t)*step(t,1.42);
          col=mix(col,trim,max(cop,sc)); bump+=0.025*max(cop,sc);
        }
      }
      float gr=fbm(g*0.3+seed*20.); col*=mix(0.78,1.08,gr);
      col*=mix(0.80,1.0,smoothstep(0.0,1.1,g.y));
      sAlbedo=col; sBump=bump;
    }
  } else if(kind==2){
    // ---- floor / roof slab
    bool roof=fb(fl,16.);
    vec2 wp=vec2(vUVo.x+lp.x,vUVo.w+lp.z);
    if(n.y>0.5){
      if(roof){
        float n1=fbm(wp*0.35+seed*9.);
        vec3 c=mix(S3(0.36,0.33,0.30),S3(0.55,0.51,0.45),n1);
        float gv=hash21(floor(wp*14.)); c*=0.82+0.3*gv*detN(wp,14.);
        float seam=smoothstep(0.03,0.0,abs(fract(wp.x/3.1)-0.5)*3.1-0.02);
        c=mix(c,c*0.55,seam*0.7);
        float ptch=smoothstep(0.62,0.66,fbm(wp*0.16+seed*31.)); c=mix(c,S3(0.22,0.21,0.21),ptch*0.6);
        // end laps of the roll roofing, staggered from strip to strip, and tar daubed along the worst seams
        float lap=smoothstep(0.03,0.0,abs(fract(wp.y/9.3+hash11(floor(wp.x/3.1))*0.7)-0.5)*9.3-0.02); c=mix(c,c*0.55,lap*0.6);
        float tar=smoothstep(0.55,0.75,vnoise(wp*vec2(0.6,0.25)+seed*5.))*smoothstep(0.20,0.0,abs(fract(wp.x/3.1)-0.5)*3.1); c=mix(c,S3(0.10,0.10,0.11),tar*0.6);
        // where the deck sags rain stands and dries: a paler silted floor inside a dark tide line
        float pd=fbm(wp*0.11+seed*13.);
        c=mix(c,c*1.16+0.012,smoothstep(0.60,0.66,pd)*0.55); c*=1.-0.32*smoothstep(0.030,0.0,abs(pd-0.615));
        sAlbedo=c; sRough=0.95; sBump=0.003*vnoise(wp*7.);
      } else {
        float pk=fract(wp.x/0.14); vec3 c=mix(S3(0.40,0.28,0.17),S3(0.52,0.38,0.24),hash11(floor(wp.x/0.14)+seed*50.));
        c*=0.85+0.15*smoothstep(0.,0.08,pk); sAlbedo=c*(0.85+0.2*vnoise(wp*vec2(40.,3.))); sAO=0.6;
      }
    } else if(n.y<-0.5){ sAlbedo=S3(0.70,0.67,0.60)*(0.85+0.2*fbm(wp)); sAO=0.5; }
    else { sAlbedo=concreteTex(vec2(lp.x+lp.z,lp.y*4.)+wp); sAO=0.8; }
  } else if(kind==3){
    // ---- projecting cornice with dentils
    vec2 g=vec2(vUVo.x+lp.x,lp.y);
    vec3 c=mix(limestone(g,seed),vTint,0.35);
    float yy=lp.y/sz.y+0.5;
    if(abs(n.y)<0.5){
      float dent=step(0.5,fract((abs(n.x)>0.5?lp.z:g.x)/0.26))*step(yy,0.45);
      float lip=step(0.78,yy);
      c*=mix(1.0,0.62,step(yy,0.45)*(1.-dent));
      c*=mix(1.0,1.08,lip);
      sBump=0.03*dent+0.03*lip+0.015*step(0.45,yy);
    }
    c*=0.82+0.25*fbm(g*0.6+seed*3.);
    float streak=fbm(vec2(g.x*3.,g.y*0.5)+seed*7.); c*=mix(1.0,0.78,smoothstep(0.5,0.8,streak));
    sAlbedo=c; sRough=0.85;
  } else if(kind==4){
    // ---- brick rubble chunk
    vec2 q=abs(n.x)>0.5?lp.zy:(abs(n.y)>0.5?lp.xz:lp.xy);
    q+=seed*17.;
    float h; vec3 c=brickTex(q,vTint,seed,det2(q),h);
    float dust=fbm(q*2.3+seed*5.);
    c=mix(c,S3(0.66,0.60,0.52),smoothstep(0.35,0.8,dust)*0.55);
    // fracture faces (everything but the two wall faces) are rough mortar and broken brick, not neat courses
    if(abs(n.z)<0.5){ float rg=fbm(q*5.+seed*3.); c=mix(c,mix(vTint*0.55,S3(0.70,0.64,0.56),rg),0.30+0.35*smoothstep(0.35,0.7,rg)); h=h*0.4+0.03*(rg-0.5); }
    float ed=rubbleEdge(lp,sz,n); float chip=1.-smoothstep(0.0,0.02+0.07*vnoise(q*7.+seed*9.),ed);
    c=mix(c,S3(0.72,0.66,0.57),chip*0.55); h-=0.03*chip;
    c=mix(c,S3(0.69,0.63,0.55),smoothstep(0.45,0.95,vSz.w)*(0.25+0.4*dust));   // dust settles on whatever faces up
    sAlbedo=c; sBump=h; sRough=0.95;
  } else if(kind==5){
    // ---- concrete / plaster rubble chunk, or (style 2) a piece of timber floor
    vec2 q=abs(n.x)>0.5?lp.zy:(abs(n.y)>0.5?lp.xz:lp.xy);
    q+=seed*23.;
    float ed=rubbleEdge(lp,sz,n); float chip=1.-smoothstep(0.0,0.02+0.07*vnoise(q*7.+seed*9.),ed);
    float rg=fbm(q*4.+seed*3.);
    vec3 c;
    if(style==2){
      // floorboards on top, lath and plaster underneath, and pale splintered wood wherever it broke
      float bi=floor(q.y/0.14), bf=fract(q.y/0.14);
      if(n.y>0.5){
        c=mix(S3(0.36,0.24,0.14),S3(0.52,0.38,0.24),hash11(bi+seed*50.));
        c*=(0.82+0.3*vnoise(vec2(q.x*3.,q.y*46.)+seed*7.))*(0.78+0.22*smoothstep(0.,0.10,bf)*detN(q,7.));
      } else if(n.y<-0.5){
        float lath=mix(0.5,step(0.45,fract(q.x/0.05)),detN(q,20.));
        float gone=smoothstep(0.42,0.52,fbm(q*1.3+seed*9.));
        c=mix(S3(0.80,0.77,0.70)*(0.85+0.2*rg),mix(S3(0.28,0.20,0.13),S3(0.56,0.43,0.29),lath),gone);
      } else {
        float yy=lp.y/sz.y+0.5;
        c=mix(S3(0.46,0.34,0.21),S3(0.74,0.60,0.41),step(0.55,yy))*(0.78+0.34*vnoise(vec2(q.x*26.,q.y*5.)+seed*3.));
      }
      c=mix(c,S3(0.80,0.68,0.48),chip*0.6);
    } else if(style==3){
      // a piece of a wrecked car: burnt sheet steel with rust, ash and a little of the paint left; black tint = rubber
      float bn=fbm(q*2.+seed*17.);
      c=mix(S3(0.11,0.105,0.10),S3(0.31,0.30,0.285),bn);
      c=mix(c,S3(0.40,0.20,0.10),smoothstep(0.50,0.72,fbm(q*3.1+seed*7.))*0.6);
      float pk=dot(vTint,vec3(1.));
      c=mix(c,vTint,smoothstep(0.52,0.70,fbm(q*1.7+seed*3.))*0.55*step(0.2,pk));
      if(pk<0.2) c=S3(0.035,0.035,0.038)*(0.8+0.5*bn);
      c=mix(c,c*0.55,chip);
    } else {
      c=concreteTex(q*1.4);
      float agg=step(0.88,hash21(floor(q*28.)))*detN(q,28.); c=mix(c,c*0.8,agg);
      float bar=smoothstep(0.012,0.0,abs(fract(q.x/0.33)-0.5)*0.33)*step(0.6,fract(seed*7.))*(style==1?0.:1.); c=mix(c,S3(0.30,0.15,0.09),bar*0.7);
      // style 1: stone / stucco in the facade colour on the two wall faces; the cut faces show the grey block core
      bool cutf=style==1&&abs(n.z)<0.5;
      if(cutf){ float cl=step(0.5,fract(q.y/0.2)); c*=0.62+0.10*cl; c=mix(c,c*0.55,smoothstep(0.55,0.75,fbm(q*3.+seed*5.))); }
      else c*=mix(vec3(1.0),vTint*1.6,style==1?0.9:0.25);
      c*=0.86+0.26*rg; c=mix(c,S3(0.74,0.72,0.68),chip*0.5);
    }
    c=mix(c,S3(0.70,0.66,0.60),smoothstep(0.45,0.95,vSz.w)*(0.2+0.4*fbm(q*2.3+seed*5.))*(style==3?0.25:1.));
    sAlbedo=c; sBump=0.02*(rg-0.5)-0.03*chip; sRough=style==3?0.8:0.95;
  } else if(kind==6){
    // ---- terracotta barrel roof tile (Spanish Revival)
    if(n.y>0.5){
      vec2 q=vec2(vUVo.x+lp.x,vUVo.w+lp.z);
      float col=q.x/0.29, rowf=q.y/0.43;
      float ci=floor(col), ri=floor(rowf);
      float fx=fract(col), fy=fract(rowf);
      float prof=sqrt(max(1.-pow(2.*fx-1.,2.),0.));
      float lap=smoothstep(0.0,0.14,fy);
      float r=hash21(vec2(ci,ri)+seed*3.);
      vec3 c=mix(S3(0.50,0.25,0.16),S3(0.70,0.41,0.26),r);
      c=mix(c,S3(0.44,0.26,0.18),step(0.86,hash21(vec2(ci,ri)*1.3+5.)));
      float dtl=detN(q,3.6);
      c*=mix(0.9,(0.55+0.5*prof)*(0.72+0.28*lap),dtl);
      c*=0.85+0.25*fbm(q*0.7);
      sAlbedo=c; sBump=(0.045*prof+0.02*fy)*dtl; sRough=0.8;
    } else { sAlbedo=S3(0.42,0.22,0.14)*(0.8+0.3*vnoise(lp.xz*8.)); sAO=0.7; }
  } else if(kind==7){
    // ---- striped canvas awning
    vec3 ac=fl>0.5?vTint:accentCol(seed);
    float st=mix(0.5,step(0.5,fract((vUVo.x+lp.x)/0.62)),aaf((vUVo.x+lp.x)/0.62));
    if(fl>0.5&&!fb(fl,2.)) st=0.;   // a plain canvas in the shop's colour
    vec3 c=mix(ac,S3(0.86,0.82,0.70),st);
    c*=0.82+0.2*vnoise(lp.xz*vec2(3.,14.)+seed*9.);
    if(n.y<-0.5) c*=0.55;
    if(style==1){
      // valance: half-round scallops cut out of the bottom edge, one per stripe
      float yy=lp.y+0.5*sz.y; float sx=(fract((vUVo.x+lp.x)/0.31)-0.5)*0.31;
      if(n.y<-0.5||(yy<0.11&&(sx*sx)/(0.155*0.155)+((0.11-yy)*(0.11-yy))/(0.11*0.11)>1.)) discard;
      c*=0.9; c=mix(c,c*0.7,smoothstep(0.035,0.0,yy-0.11+0.11*sqrt(max(1.-(sx*sx)/(0.155*0.155),0.)))*0.6);
    }
    sAlbedo=c; sRough=0.95; sBump=0.004*sin(lp.z*40.)*aaf(lp.z*6.37);
  } else if(kind==8){
    // ---- distant context block (outside the destructible core)
    if(n.y>0.5){ sAlbedo=S3(0.42,0.39,0.35)*(0.85+0.25*fbm(lp.xz*0.3+seed*9.)); }
    else {
      float a=abs(n.x)>0.5?lp.z:lp.x; float yy=lp.y+sz.y*0.5;
      vec2 g=vec2(a+seed*31.,yy);
      float h; vec3 c=brickTex(g,vTint,seed,det2(g),h);
      vec2 wc=vec2(fract(g.x/3.4),fract(yy/3.7));
      float win=step(0.28,wc.x)*step(wc.x,0.72)*step(0.28,wc.y)*step(wc.y,0.78)*step(yy,sz.y-0.8)*detN(g,0.6);
      c=mix(c,S3(0.10,0.13,0.17),win);
      c*=0.8+0.3*fbm(g*0.2+seed*4.);
      sAlbedo=c; sRough=mix(0.9,0.3,win);
    }
  } else if(kind==9){
    float row=floor(vUVo.w+0.5);
    if(style==0){
      // ---- the theatre's vertical sign: stacked letters in a bulb-lit frame under a sunburst crown
      vec2 uv=vec2(lp.z/sz.z+0.5,lp.y/sz.y+0.5);
      if(n.x>0.) uv.x=1.-uv.x;
      vec2 pm=vec2(uv.x*sz.z,uv.y*sz.y);
      float capH=1.5, footH=0.9;
      // the crown is a half-round, the foot tapers to a point
      float cy=pm.y-(sz.y-capH);
      if(cy>0.){ float rx=(pm.x-0.5*sz.z)/(0.5*sz.z), ry=cy/capH; if(rx*rx+ry*ry>1.) discard; }
      if(pm.y<footH&&abs(pm.x-0.5*sz.z)>0.5*sz.z*(0.35+0.65*pm.y/footH)) discard;
      if(abs(n.x)>0.5){
        float ty=(pm.y-footH)/(sz.y-capH-footH);
        float tx=texture2D(uSignTex,vec2(uv.x*0.125,ty)).r*step(0.,ty)*step(ty,1.);
        vec3 body=S3(0.40,0.06,0.05)*(0.8+0.3*vnoise(pm*6.));
        float edge=min(pm.x,sz.z-pm.x);
        float band=step(edge,0.22)*step(footH,pm.y)*step(pm.y,sz.y-capH);
        float bulbD=length(vec2(fract(pm.y/0.24)-0.5,(edge-0.11)/0.24));
        float bulb=smoothstep(0.30,0.12,bulbD)*band;
        float chase=step(0.34,fract(pm.y/0.96-uTime*1.6));
        float flick=0.92+0.08*sin(uTime*31.+seed*40.);
        // sunburst: rays fanning up from the base of the crown
        float ang=atan(pm.x-0.5*sz.z,max(cy,0.001)); float rr=length(vec2(pm.x-0.5*sz.z,cy));
        float rays=step(0.,cy)*step(0.5,fract(ang*2.6+0.25))*step(0.28,rr);
        float sun=step(0.,cy)*step(rr,0.28);
        float pulse=0.75+0.25*sin(uTime*2.2-rr*5.);
        sAlbedo=mix(body,S3(0.85,0.72,0.40),max(band*0.5,rays));
        sEmis=S3(1.0,0.86,0.42)*tx*2.4*flick + S3(1.0,0.95,0.82)*pow(tx,3.)*0.8 + S3(1.0,0.78,0.40)*bulb*chase*2.4 + S3(1.0,0.62,0.18)*(rays*1.4*pulse+sun*2.6);   // lit, but still legible in daylight
        sRough=0.45;
      } else { sAlbedo=S3(0.80,0.70,0.40)*(0.7+0.3*vnoise(lp.yz*5.)); sRough=0.5; }
    } else if(style<3){
      // ---- a shop's hanging sign: 1 a board lettered across, 2 a blade lettered down
      if(abs(n.x)>0.5){
        vec2 uv=vec2(lp.z/sz.z+0.5,lp.y/sz.y+0.5);
        if(n.x>0.) uv.x=1.-uv.x;
        float tu=style==1?uv.x:1.-uv.y, tv=style==1?uv.y:uv.x;
        vec2 pm=vec2(uv.x*sz.z,uv.y*sz.y); float edge=min(min(pm.x,sz.z-pm.x),min(pm.y,sz.y-pm.y));
        // the name is as large as fits inside the border, in the proportions it was cut in
        float asp=max((vWin.y-vWin.x)*12.,0.5); float alo=style==1?sz.z:sz.y, acr=style==1?sz.y:sz.z;
        float lh=min((alo-0.30)/asp*1.35,acr-0.30);   // a long name is condensed by up to a third, as a signwriter would
        tu=(tu-0.5)*alo/min(asp*lh,alo-0.30)+0.5; tv=(tv-0.5)*acr/lh+0.5;
        float tx=signTxt(row,mix(vWin.x,vWin.y,tu),tv);
        vec3 board,ink; signPal(row,board,ink);
        float lw=fwidth(edge)*0.7;   // no ruled line is drawn thinner than the screen can show
        tx=smoothstep(0.08,0.6,tx);
        float rim=step(edge,max(0.045,lw*1.4));
        if(fb(fl,1.)){
          // neon: dark sheet metal, the letters and a border tube alight
          vec3 neon=mod(row,3.)<1.?S3(1.0,0.20,0.12):mod(row,3.)<2.?S3(0.25,0.85,1.0):S3(1.0,0.62,0.15);
          float tube=step(abs(edge-0.09),max(0.018,lw));
          sAlbedo=mix(S3(0.07,0.07,0.08),neon*0.5,max(tx,tube));
          sEmis=neon*(tx*2.4+tube*1.6)*(0.93+0.07*sin(uTime*29.+seed*50.));
          sRough=0.4;
        } else {
          sAlbedo=mix(mix(board,ink,tx),ink*0.8,rim)*(0.9+0.15*vnoise(pm*7.+seed*9.));
          sRough=0.6;
        }
      } else { sAlbedo=S3(0.08,0.08,0.09); sRough=0.5; }
    } else if(style==3){
      // ---- a name in separate letters fixed to the wall: only the letters are there
      if(abs(n.z)<0.5) discard;
      vec2 uv=vec2(lp.x/sz.x+0.5,lp.y/sz.y+0.5);
      if(n.z<0.) discard;
      float su=mix(vWin.x,vWin.y,uv.x);
      float tx=signTxt(row,su,uv.y);
      // a dark edge round pale and gilt letters, heavier below and to the right where the shadow falls, so the
      // name reads on striped brick as well as on plain
      float rk=smoothstep(0.08,0.3,dot(vTint,vec3(0.3,0.5,0.2)));   // dark letters need none
      rk*=1.-smoothstep(0.02,0.05,max(fwidth(uv.y),fwidth(uv.x)*sz.x/sz.y));   // nor does a name too far off, or too edge-on, to show one
      float du=0.030*rk*sz.y/max(sz.x,0.1)*(vWin.y-vWin.x), dv=0.030*rk;
      float rimL=max(max(signTxt(row,su+du,uv.y),signTxt(row,su-du,uv.y)),max(signTxt(row,su,uv.y+dv),signTxt(row,su,uv.y-dv)));
      rimL=max(rimL,max(signTxt(row,su-du*1.9,uv.y+dv*1.9),signTxt(row,su-du*1.2,uv.y+dv*1.2)));
      if(tx<0.38&&rimL<0.45) discard;
      float face=step(0.38,tx);
      sAlbedo=mix(S3(0.045,0.04,0.035),vTint*(0.9+0.2*vnoise(lp.xy*9.)),face); sRough=mix(0.8,0.35,face);
    } else if(style==5){
      // ---- a painted signboard over a shop: a ruled border and the name, in the shop's own colours
      vec2 uv=vec2(lp.x/sz.x+0.5,lp.y/sz.y+0.5);
      if(n.z<-0.5) uv.x=1.-uv.x;
      vec3 board,ink; signPal(row,board,ink);
      vec2 pm=vec2(uv.x*sz.x,uv.y*sz.y); float edge=min(min(pm.x,sz.x-pm.x),min(pm.y,sz.y-pm.y));
      float th=clamp(vWin.z,0.2,0.75);
      float tx=signTxt(row,mix(vWin.x,vWin.y,(uv.x-0.5)/max(vWin.w,0.05)+0.5),(uv.y-0.5)/th+0.5)*step(0.5,abs(n.z));
      float rule=step(abs(edge-0.085),max(0.02,fwidth(edge)*0.7))*step(0.5,abs(n.z));
      tx=smoothstep(0.08,0.6,tx);
      vec3 c=mix(board,ink,max(tx,rule*0.8));
      c*=0.88+0.2*vnoise(pm*vec2(2.,26.)+seed*7.);   // brush marks along the boards
      sAlbedo=c; sRough=0.62; sBump=0.004*tx;
    } else {
      // ---- rooftop sign: neon letters on an open steel lattice, read from both sides
      if(abs(n.z)<0.5) discard;
      if(n.z<0.&&vInfo.z>0.5) discard;   // a three-faced sign reads from outside only, or the far faces show through the near one
      vec2 uv=vec2(lp.x/sz.x+0.5,lp.y/sz.y+0.5);
      if(n.z<0.) uv.x=1.-uv.x;
      float lg=vWin.z, used=max(vWin.w,0.05);
      float ty=(uv.y-lg)/(1.-lg), tu=(uv.x-0.5)/used+0.5;
      float tx=signTxt(row,mix(vWin.x,vWin.y,tu),ty);
      vec2 pm=vec2(uv.x*sz.x,uv.y*sz.y);
      float post=step(abs(fract(pm.x/1.6+0.5)-0.5)*1.6,0.045);
      float rail=step(abs(pm.y-lg*sz.y-0.05),0.04)+step(abs(pm.y-sz.y+0.06),0.04)+step(abs(pm.y-0.06),0.04);
      float brace=step(abs(fract((pm.x+pm.y)/1.6)-0.5)*1.6,0.03)*step(pm.y,lg*sz.y);
      float frame=clamp(post+rail+brace,0.,1.)*step(abs(tu-0.5),0.5+0.4/sz.x);
      if(tx<0.4&&frame<0.5) discard;
      float on=step(0.4,tx);
      float flick=0.94+0.06*sin(uTime*23.+seed*60.);
      sAlbedo=mix(S3(0.10,0.10,0.11),vTint,on);
      sEmis=vTint*on*1.15*flick;
      sRough=0.5;
    }
  } else if(kind==10){
    if(style==1){
      // ---- one face of the theatre's marquee: the name in neon over a lit programme board with changeable letters
      if(abs(n.z)<0.5){ sAlbedo=S3(0.55,0.10,0.08); sRough=0.5; }
      else {
        float a=lp.x/sz.x+0.5; if(n.z<0.) a=1.-a;
        float yy=lp.y/sz.y+0.5;
        vec2 pm=vec2(a*sz.x,yy*sz.y);
        float split=0.60;
        if(yy<split){
          float ty=(yy-0.17)/(split-0.27);
          float lw=min(0.92,(vWin.y-vWin.x)*12.*(split-0.27)*sz.y/sz.x*1.05);   // letters keep their shape; a long title is squeezed to fit
          float tu=(a-0.5)/lw+0.5;
          float tx=signTxt(floor(vUVo.w+0.5),mix(vWin.x,vWin.y,tu),ty);
          float track=step(abs(fract((yy-0.10)/(split-0.16)*3.+0.5)-0.5),0.03);
          vec3 panel=S3(0.93,0.91,0.84);
          sAlbedo=mix(mix(panel,panel*0.8,track),S3(0.62,0.05,0.04),tx);
          sEmis=panel*(1.-tx)*0.42;
          float bulb=smoothstep(0.30,0.10,length(vec2(fract(pm.x/0.22)-0.5,(pm.y-0.07)/0.22)))*step(pm.y,0.16);
          sAlbedo=mix(sAlbedo,S3(0.50,0.09,0.07),step(pm.y,0.15));
          sEmis=mix(sEmis,vec3(0.),step(pm.y,0.15))+S3(1.0,0.80,0.46)*bulb*2.4*(0.7+0.3*sin(uTime*6.+floor(pm.x/0.22)*2.1));
        } else {
          float ty=(yy-split-0.05)/(1.-split-0.12);
          float lw=min(0.86,(vWin.w-vWin.z)*12.*(1.-split-0.12)*sz.y/sz.x*1.05);
          float tu=(a-0.5)/lw+0.5;
          float tx=signTxt(13.,mix(vWin.z,vWin.w,tu),ty);
          float tube=step(abs(yy-split-0.025),0.012)+step(abs(yy-0.975),0.012);
          sAlbedo=mix(S3(0.20,0.04,0.04),S3(0.9,0.5,0.3),max(tx,tube));
          sEmis=S3(1.0,0.86,0.42)*tx*2.5*(0.92+0.08*sin(uTime*27.))+S3(1.0,0.22,0.10)*tube*2.2;
        }
        sRough=0.4;
      }
    } else
    // ---- theatre marquee canopy
    if(n.y<-0.5){
      vec2 q=lp.xz/0.34; vec2 f=fract(q)-0.5;
      float bulb=smoothstep(0.30,0.10,length(f));
      float tw=0.75+0.25*sin(uTime*5.+hash21(floor(q))*40.);
      sAlbedo=S3(0.62,0.56,0.42); sEmis=S3(1.0,0.80,0.46)*bulb*2.4*tw;
    } else if(n.y>0.5){ sAlbedo=S3(0.25,0.24,0.23); }
    else { sAlbedo=S3(0.45,0.09,0.07); sRough=0.5; }
  } else if(kind==13){
    // ---- park masonry and woodwork: dressed limestone in courses, or painted boards
    float a=abs(n.x)>0.5?lp.z:lp.x;
    vec2 g=abs(n.y)>0.5?lp.xz+seed*17.:vec2(a+seed*13.,lp.y+sz.y*0.5);
    vec3 c;
    if(fb(fl,1.)){
      c=limestone(g,seed);
      if(abs(n.y)<0.5){ float row=floor(g.y/0.27); float jx=abs(fract(g.x/0.62+0.5*mod(row,2.))-0.5)*0.62, jy=abs(fract(g.y/0.27)-0.5)*0.27; c*=1.-0.22*smoothstep(0.012,0.003,min(jx,jy))*detN(g,5.); }
      c*=mix(0.82,1.08,fbm(g*0.6+seed*20.));
      sAlbedo=c; sRough=0.9;
    } else {
      float bd=abs(n.y)>0.5?lp.x:lp.y;
      c=vTint*(0.90+0.12*vnoise(vec2(bd*2.,a*30.)+seed*7.));
      c*=1.-0.18*smoothstep(0.012,0.003,abs(fract(bd/0.14)-0.5)*0.14)*detN(vec2(bd),9.);
      sAlbedo=c; sRough=0.6;
    }
  } else if(kind==12){
    // ---- projecting facade trim: sills, lintels, belt courses, tower piers
    float a=abs(n.x)>0.5?lp.z:lp.x;
    vec2 g=vec2(vUVo.x+a,y0+lp.y+sz.y*0.5);
    vec3 c;
    if(fb(fl,1.)) c=limestone(g,seed);
    else if(fb(fl,4.)) c=concreteTex(g)*1.05;
    else c=vTint*(0.9+0.2*vnoise(g*9.));
    if(abs(n.z)>0.5){
      if(fb(fl,2.)){ float vj=step(0.12,fract((lp.x+sz.x*0.5)/0.115)); c*=0.8+0.2*vj*detN(lp.xy,8.7); }
      if(fb(fl,8.)){ float flute=cos(lp.x*48.)*aaf(lp.x*7.64); c*=0.93+0.07*flute; sBump=0.012*flute; }
    }
    c*=mix(0.80,1.10,fbm(g*0.28+seed*20.));
    float streak=fbm(vec2(g.x*2.6,g.y*0.22)+seed*7.); c*=mix(1.0,0.84,smoothstep(0.52,0.82,streak));
    sAlbedo=c; sRough=0.88;
  } else if(style==5){
    // ---- interior partition: painted plaster with a baseboard and a dado line; lath shows on the cut ends
    float a=abs(n.x)>0.5?lp.z:lp.x; float yb=lp.y+sz.y*0.5;
    vec3 c=mix(S3(0.76,0.73,0.65),vTint,0.6)*(0.88+0.16*fbm(vec2(a,lp.y)*1.3+seed*9.));
    c=mix(c,c*0.86,step(yb,1.0)); c*=1.-0.18*smoothstep(0.02,0.0,abs(yb-1.0));
    c=mix(c,S3(0.30,0.21,0.14),step(yb,0.15));
    bool end=abs(n.y)>0.5||(abs(n.x)>0.5&&sz.x>sz.z)||(abs(n.z)>0.5&&sz.z>sz.x);
    if(end) c=S3(0.52,0.42,0.31)*(0.75+0.35*step(0.5,fract(lp.y/0.07)));
    sAlbedo=c; sRough=0.93; sAO=0.78;
  } else if(style==6){
    // ---- furniture: desks, cabinets and counters, with drawer and shelf lines
    float a=abs(n.x)>0.5?lp.z:lp.x; float yb=lp.y+sz.y*0.5;
    vec3 c=vTint*(0.86+0.24*vnoise(vec2(a*3.,lp.y*38.)+seed*7.));
    float side=step(abs(n.y),0.5);
    float dr=smoothstep(0.014,0.004,abs(fract(yb/0.37)-0.5)*0.37)*side*step(0.9,sz.y);
    float dv=smoothstep(0.012,0.004,abs(fract(a/0.52+0.5)-0.5)*0.52)*side;
    c*=1.-0.45*max(dr,dv*0.7);
    c*=mix(1.0,1.12,step(0.5,n.y));
    sAlbedo=c; sRough=0.58; sAO=0.82;
  } else {
    // ---- rooftop mechanical unit / painted metal
    float a=abs(n.x)>0.5?lp.z:lp.x;
    vec3 c=mix(S3(0.55,0.56,0.56),vTint,0.3);
    float louv=step(0.5,fract(lp.y/0.11))*step(abs(n.y),0.5)*step(0.55,fract(seed*5.+floor(a/1.3)*0.37));
    c*=1.0-0.35*louv;
    c*=0.8+0.3*fbm(vec2(a,lp.y)*0.8+seed*9.);
    float rust=smoothstep(0.6,0.8,fbm(vec2(a*1.7,lp.y*0.6)+seed*13.)); c=mix(c,S3(0.40,0.20,0.10),rust*0.6);
    sAlbedo=c; sRough=0.6; sBump=0.01*louv;
  }
  // ---- blast damage: soot, cracks
  // around a blast hole the wall is scorched and cracked, fading out with distance (continuous across panels)
  dmg=max(dmg,0.95*gHK);
  if(gPk>0.&&gPd<0.3){
    // a bullet strike: a shallow crater of fresh, pale masonry with a dark pit in the middle and a dusting round it
    float pn=vnoise(lp.xy*38.+seed*9.)-0.5, pa=vnoise(lp.xy*90.+seed*5.);
    float chip=smoothstep(0.085,0.055,gPd+pn*0.05);
    float pit=smoothstep(0.034,0.016,gPd+pn*0.02);
    vec3 fresh=mix(S3(0.66,0.60,0.52),sAlbedo*1.9,0.45)*(0.8+0.3*pa);
    sAlbedo=mix(sAlbedo,mix(sAlbedo,S3(0.62,0.57,0.50),0.22),smoothstep(0.26,0.09,gPd));
    sAlbedo=mix(sAlbedo,fresh,chip*0.9);
    sAlbedo=mix(sAlbedo,sAlbedo*0.28,pit);
    sBump-=0.03*chip; sRough=mix(sRough,0.97,chip);
  }
  if(dmg>0.01){
    vec2 q=abs(n.x)>0.5?lp.zy:(abs(n.y)>0.5?lp.xz:lp.xy);
    if(kind==0&&abs(n.z)>0.5) q=vec2(vUVo.x+lp.x,y0+lp.y+sz.y*0.5);
    float so=fbm(q*0.9+seed*11.);
    // soot: a warm grey scorch, heaviest in patches, never pure black
    sAlbedo=mix(sAlbedo,sAlbedo*vec3(0.36,0.33,0.30),clamp(dmg*(0.45+so),0.,0.85));
    if(dmg>0.15&&kind!=7&&kind!=9&&kind!=10){
      // spalled patches: the finish has come away and shows the rough core
      vec3 core=mix(S3(0.52,0.47,0.40),vTint,0.35)*(0.62+0.5*vnoise(q*13.+seed*3.))*(0.8+0.3*hash21(floor(q*vec2(4.2,11.)+seed*9.)));
      float spn=fbm(q*1.6+seed*7.);
      float sp=smoothstep(0.70-0.30*dmg,0.73-0.30*dmg,spn);
      float rim=smoothstep(0.64-0.30*dmg,0.70-0.30*dmg,spn)*(1.-sp);
      sAlbedo=mix(sAlbedo,core,sp*0.9);
      sAlbedo*=1.-0.35*rim;
      sBump-=0.03*sp;
      // cracks: a warped fracture net, only where the wall took the load, wide in places and hairline in others,
      // with a chipped lighter lip along each side
      vec2 qw=q*1.05+seed*3.+(vec2(vnoise(q*2.1+seed*7.),vnoise(q*2.1+seed*7.+13.))-0.5)*0.7+(vec2(vnoise(q*11.+seed*3.),vnoise(q*11.+seed*3.+7.))-0.5)*0.13+(vec2(vnoise(q*31.+seed*5.),vnoise(q*31.+seed*5.+3.))-0.5)*0.05;   // kinked, not a drawn curve
      float cd=crackV(qw);
      float wv=0.003+0.016*dmg*vnoise(q*1.3+seed*17.);
      float msk=smoothstep(0.50,0.66,vnoise(q*0.5+seed*5.)+dmg*0.42)*(1.-smoothstep(0.05,0.16,fwidth(cd)));
      msk*=smoothstep(0.36,0.52,vnoise(q*1.9+seed*29.));   // cracks run a way and stop, they do not close into cells
      float cr=smoothstep(wv,wv*0.4,cd)*msk;
      float chip=smoothstep(wv*4.,wv,cd)*msk*smoothstep(0.35,0.7,vnoise(q*7.+seed*23.));
      sAlbedo=mix(sAlbedo,core*1.15,chip*0.6);
      sAlbedo=mix(sAlbedo,vec3(0.07,0.06,0.05),cr*0.78);
      sBump-=0.035*cr+0.012*chip;
    }
    sEmis*=1.-dmg;
  }
}
`;

// ------------------------------------------------------------------------------------------
// Ground: asphalt / sidewalk / ballast / dirt blended from a rasterised layout mask.
// ------------------------------------------------------------------------------------------
export const GROUND_FRAG_PARS = /* glsl */ `
varying vec3 vWp;
uniform sampler2D uMask;
uniform sampler2D uOcc;
uniform float uOccExt;
uniform float uExt;
uniform vec4 uCrater[12];
vec3 sAlbedo; float sRough; float sBump;
void groundSurface(){
  vec2 p=vWp.xz;
  vec2 muv=p/(2.*uExt)+0.5;
  vec3 m=vec3(0.);
  if(muv.x>0.&&muv.x<1.&&muv.y>0.&&muv.y<1.) m=texture2D(uMask,muv).rgb;
  float dist=length(vWp-cameraPosition);
  float near=1.-smoothstep(30.,140.,dist);
  vec2 ouv=p/(2.*uOccExt)+0.5; vec3 oc3=vec3(0.);
  if(ouv.x>0.&&ouv.x<1.&&ouv.y>0.&&ouv.y<1.) oc3=texture2D(uOcc,ouv).rgb;
  // dry caliche dirt and scrub grass
  float n1=fbm(p*0.045), n2=fbm(p*0.9+31.);
  vec3 dirt=mix(S3(0.52,0.41,0.29),S3(0.66,0.56,0.42),n1);
  dirt*=0.84+0.3*n2;
  // dry prairie grass takes over away from the centre: olive where it holds water, straw where it has burnt off
  float gr=smoothstep(0.36,0.60,fbm(p*0.03+7.)+0.25*smoothstep(260.,520.,length(p)));
  vec3 grass=mix(S3(0.30,0.34,0.16),S3(0.55,0.50,0.27),clamp(0.55*vnoise(p*0.6)+0.75*fbm(p*0.011+19.)-0.1,0.,1.))*(0.72+0.5*vnoise(p*7.)*near+0.12);
  grass*=0.86+0.28*fbm(p*0.19+53.);
  dirt=mix(dirt,grass,gr*0.88);
  float bump=(n2-0.5)*0.01;
  vec3 col=dirt; float rough=0.97;
  // parks: a watered lawn, mown in stripes, with brick-paved walks
  float lawn=smoothstep(0.35,0.65,oc3.g), walk=smoothstep(0.35,0.65,oc3.b)*lawn;
  if(lawn>0.001){
    vec3 turf=mix(S3(0.17,0.27,0.09),S3(0.30,0.37,0.14),fbm(p*0.33+3.));
    turf*=0.93+0.07*sin((p.x+p.y)*0.85);
    turf*=0.80+0.36*vnoise(p*11.)*near+0.18*(1.-near);
    turf=mix(turf,S3(0.42,0.40,0.20),smoothstep(0.62,0.85,fbm(p*0.5+77.))*0.5);
    col=mix(col,turf,lawn); bump=mix(bump,0.012*vnoise(p*11.)*near,lawn); rough=mix(rough,0.95,lawn);
    vec2 bq=p/vec2(0.21,0.105); bq.x+=0.5*mod(floor(bq.y),2.);
    vec2 bf=fract(bq); vec2 bw=fwidth(bq);
    float bm=smoothstep(0.,0.07+bw.x,bf.x)*smoothstep(0.,0.07+bw.x,1.-bf.x)*smoothstep(0.,0.13+bw.y,bf.y)*smoothstep(0.,0.13+bw.y,1.-bf.y);
    float bk=1.-smoothstep(0.25,0.8,max(bw.x,bw.y));
    vec3 pav=mix(S3(0.44,0.24,0.17),S3(0.60,0.36,0.26),hash21(floor(bq)))*(0.85+0.2*vnoise(p*19.));
    pav=mix(S3(0.50,0.33,0.25),mix(S3(0.52,0.47,0.40),pav,bm),bk);
    pav*=1.-0.14*smoothstep(0.5,0.8,fbm(p*0.4+5.));
    col=mix(col,pav,walk); bump=mix(bump,0.004*bm*bk,walk); rough=mix(rough,0.86,walk);
  }
  // gravel ballast
  float bal=smoothstep(0.38,0.62,m.b);
  // crushed stone: two octaves of fine noise, not a grid, so it never reads as square tiles
  float gh=clamp(0.5+1.5*(0.55*vnoise(p*15.)+0.45*vnoise(p*37.+7.)-0.5),0.,1.);
  vec3 gravel=mix(S3(0.36,0.34,0.33),S3(0.66,0.62,0.57),gh)*(0.8+0.25*fbm(p*0.4));
  gravel=mix(S3(0.50,0.47,0.44)*(0.85+0.2*fbm(p*0.4)),gravel,near);
  col=mix(col,gravel,bal); bump=mix(bump,0.02*gh*near,bal);
  // concrete sidewalks / aprons
  float con=smoothstep(0.40,0.60,m.g);
  vec3 conc=mix(S3(0.63,0.60,0.54),S3(0.78,0.75,0.68),fbm(p*0.5+3.));
  conc*=0.9+0.14*vnoise(p*23.)*near;
  vec2 jf=abs(fract(p/1.52)-0.5)*1.52;
  float joint=smoothstep(0.022,0.006,min(jf.x,jf.y))*near;
  conc*=1.-0.38*joint;
  float stain=smoothstep(0.55,0.8,fbm(p*0.35+11.)); conc*=1.-0.16*stain;
  col=mix(col,conc,con); bump=mix(bump,-0.004*joint,con); rough=mix(rough,0.9,con);
  // asphalt
  float road=smoothstep(0.40,0.60,m.r);
  float an=vnoise(p*13.)*0.6+vnoise(p*43.)*0.4;
  vec3 asph=mix(S3(0.315,0.32,0.325),S3(0.435,0.435,0.435),fbm(p*0.12+5.));   // a cool grey, so the low sun does not turn it to dirt
  asph*=0.82+0.36*an*near+0.18*(1.-near);
  float seal=0.;
  if(near>0.02){
    // hairline cracks follow the contour lines of a slow noise field, so they wander instead of forming cells
    // short hairline cracks: pieces of the contour lines of a noise field, broken up so none runs on like a hose,
    // and dropped entirely once a line would be thinner than a pixel
    float cv=fbm(p*0.8+9.)-0.5; float cf=fwidth(cv);
    float crack=(1.-smoothstep(0.004,0.009,abs(cv)))*(1.-smoothstep(0.004,0.009,cf));
    crack*=smoothstep(0.50,0.62,vnoise(p*0.45+3.))*smoothstep(0.45,0.60,vnoise(p*0.07+31.));
    asph=mix(asph,S3(0.16,0.16,0.16),crack*0.6);
    seal=crack*0.3;
    vec2 sfw=fwidth(p*55.); float stone=vnoise(p*55.)*(1.0-smoothstep(0.25,0.9,max(sfw.x,sfw.y)));
    asph*=1.0+0.22*smoothstep(0.62,0.9,stone)*near;
  }
  // utility-cut repairs: a few squared-off patches of newer, darker asphalt with a tar seam round them
  vec2 pcl=p/vec2(11.,7.), pci=floor(pcl), pcf=fract(pcl);
  float pch=step(0.86,hash21(pci+71.));
  vec2 pdq=abs(pcf-vec2(0.3+0.4*hash21(pci+3.),0.3+0.4*hash21(pci+9.)))-vec2(0.10+0.14*hash21(pci+5.),0.12+0.14*hash21(pci+13.));
  float pd=max(pdq.x*11.,pdq.y*7.)+(vnoise(p*2.3)-0.5)*0.22, pw=max(fwidth(pd),0.004)+0.05;
  float ptch=pch*(1.-smoothstep(-pw,pw,pd));
  asph=mix(asph,asph*0.80,ptch);
  asph=mix(asph,S3(0.13,0.13,0.13),pch*(1.-smoothstep(0.02,0.045+pw,abs(pd)))*0.22*near);
  float oil=smoothstep(0.72,0.9,fbm(p*0.6+41.)); asph*=1.-0.22*oil;
  col=mix(col,asph,road); bump=mix(bump,0.004*an*near,road); rough=mix(rough,0.74-0.22*oil-0.30*seal*near,road);   // worn smooth enough to take a sheen towards the low sun
  // kerb stone along the sidewalk edge + shadowed gutter
  float kerb=smoothstep(0.30,0.42,m.g)*(1.-smoothstep(0.58,0.72,m.g))*smoothstep(0.15,0.4,m.r+m.g);
  col=mix(col,S3(0.80,0.77,0.70)*(0.9+0.1*vnoise(p*9.)),kerb*0.85);
  float gut=smoothstep(0.10,0.24,m.g)*(1.-smoothstep(0.28,0.38,m.g))*step(0.3,m.r);
  col*=1.-0.45*gut;
  // beyond the mapped streets the town carries on as a plain grid of residential blocks (src/city.js stands the
  // houses on it); the lines are box-filtered so they settle to an even tone in the distance instead of shimmering
  float rd=length(p);
  if(rd>440.){
    vec2 gd=vec2(abs(mod(p.x,96.)-48.),abs(mod(p.y,64.)-32.)), gw=fwidth(p);
    float sx=clamp((3.4-gd.x)/max(gw.x,0.01)+0.5,0.,1.); sx=mix(sx,0.071,smoothstep(0.25,0.9,gw.x/96.));
    float sz=clamp((3.4-gd.y)/max(gw.y,0.01)+0.5,0.,1.); sz=mix(sz,0.106,smoothstep(0.25,0.9,gw.y/64.));
    float rs=max(sx,sz)*smoothstep(440.,540.,rd)*(1.-smoothstep(0.05,0.3,m.r+m.g+m.b));
    col=mix(col,S3(0.42,0.42,0.42)*(0.85+0.3*fbm(p*0.05)),rs); rough=mix(rough,0.9,rs);
  }
  // contact shade at the foot of the buildings
  { float oc=smoothstep(0.1,0.94,oc3.r); col*=1.-0.5*oc*sqrt(oc); }
  // craters from shells and heavy charges: a bowl of torn sub-base, a heaved rim of broken paving, cracks running
  // out from it and spoil thrown across the ground round about
  for(int i=0;i<12;i++){
    vec4 cr=uCrater[i]; if(cr.z<=0.) continue;
    vec2 d=p-cr.xy; float rr=length(d);
    if(rr>cr.z*2.6) continue;
    float ang=atan(d.y,d.x);
    float wob=1.+0.15*sin(ang*3.+cr.w*40.)+0.09*sin(ang*7.+cr.w*17.)+0.16*(vnoise(d*2.3+cr.w*9.)-0.5);
    float r=rr/(cr.z*wob);
    float bowl=1.-smoothstep(0.80,1.0,r);
    float rim=smoothstep(0.78,0.98,r)*(1.-smoothstep(1.02,1.34,r));
    float spn=vnoise(d*3.1+cr.w*31.)+0.5*vnoise(d*8.3+cr.w*7.);
    float spoil=(1.-smoothstep(1.1,2.5,r))*smoothstep(0.62,0.95,spn+0.35*(1.-r*0.4));
    vec3 earth=mix(S3(0.30,0.23,0.16),S3(0.52,0.44,0.32),vnoise(d*5.+cr.w*3.))*(0.45+0.55*smoothstep(0.,0.9,r));
    earth*=0.75+0.5*vnoise(d*17.);
    vec3 broken=mix(col*1.2,S3(0.50,0.47,0.42),0.55)*(0.62+0.50*step(0.5,vnoise(d*5.+cr.w*5.)));
    // soot scorched into the ground by the burst
    col*=1.-0.30*(1.-smoothstep(0.9,2.4,r));
    col=mix(col,mix(col,earth,0.85),spoil*(1.-bowl));
    float ck=(1.-smoothstep(0.0,0.035*(1.+rr),abs(sin(ang*4.+cr.w*23.+vnoise(d*1.3+cr.w)*2.8))*rr*0.5))*(1.-smoothstep(1.2,2.3,r))*step(1.0,r);
    col*=1.-0.65*ck;
    col=mix(col,broken,rim);
    col=mix(col,earth,bowl);
    float h=-0.30*cr.z*bowl*(1.-min(r*r,1.))+0.07*rim*(0.6+0.8*vnoise(d*4.))+0.03*spoil*vnoise(d*9.)+0.02*bowl*vnoise(d*13.);
    bump=mix(bump,0.,max(bowl,rim))+h;
    rough=mix(rough,0.97,max(bowl,max(rim,spoil*0.6)));
  }
  sAlbedo=col; sRough=rough; sBump=bump;
}
`;
