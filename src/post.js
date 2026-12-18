// Post-processing: the scene is rendered into a multisampled HDR buffer, then
//   1. ambient occlusion from the depth buffer (half resolution, depth-aware blur) grounds walls, rubble and props,
//   2. bloom (threshold + mip chain) lets fire, lamps, the marquee and sun glints glow,
//   3. one composite pass applies both, tone-maps, grades the colour, vignettes and dithers to the screen.
// The first-person weapon is drawn afterwards straight to the screen, so none of this touches it.
import * as THREE from 'three';

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv=position.xy*0.5+0.5; gl_Position=vec4(position.xy,0.0,1.0); }`;

const AO_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDepth; uniform vec2 uRes; uniform vec2 uFull; uniform vec4 uProj; uniform float uRadius;
float viewZ(vec2 uv){ float d=texture2D(tDepth,uv).x; return (uProj.z*uProj.w)/((uProj.w-uProj.z)*d-uProj.w); }
// half-resolution pixels sit on the corners of four depth texels: snap to one texel centre so the choice is stable
vec3 posAt(vec2 uv){ uv=(floor(uv*uFull)+0.5)/uFull; float z=viewZ(uv); return vec3((uv*2.0-1.0)*uProj.xy*-z,z); }
void main(){
  float d=texture2D(tDepth,(floor(vUv*uFull)+0.5)/uFull).x;
  if(d>=0.999995){ gl_FragColor=vec4(1.0,4000.0,0.0,1.0); return; }
  vec3 p=posAt(vUv);
  vec3 n=normalize(cross(dFdx(p),dFdy(p)));
  float dist=-p.z;
  float rpx=clamp(uRadius/(uProj.y*dist)*0.5*uRes.y,3.0,42.0);
  float rw=rpx*uProj.y*dist*2.0/uRes.y;
  // rotation repeats every 4x4 pixels, which the 5-tap blur then removes exactly
  vec2 fc=mod(floor(gl_FragCoord.xy),4.0);
  float ang=fract((fc.x+fc.y*4.0)*0.4375+0.03)*6.2832;
  float occ=0.0;
  for(int i=0;i<8;i++){
    float t=(float(i)+0.5)/8.0; float a=ang+float(i)*2.399963;
    vec2 uv=vUv+vec2(cos(a),sin(a))*sqrt(t)*rpx/uRes;
    vec3 v=posAt(uv)-p; float l2=dot(v,v);
    occ+=max(dot(n,v)*inversesqrt(l2+1e-4)-0.12,0.0)*max(1.0-l2/(rw*rw),0.0);
  }
  float ao=1.0-clamp(occ*0.52,0.0,1.0);
  gl_FragColor=vec4(mix(1.0,ao,exp(-dist*0.009)),dist,0.0,1.0);
}`;

const BLUR_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tAO; uniform vec2 uDir;
void main(){
  vec2 c=texture2D(tAO,vUv).xy; float sum=c.x*0.2, w=0.2;
  for(int i=-2;i<=2;i++){
    if(i==0) continue;
    vec2 s=texture2D(tAO,vUv+uDir*float(i)).xy;
    float k=0.2*max(0.0,1.0-abs(s.y-c.y)/(0.04*c.y+0.06));
    sum+=s.x*k; w+=k;
  }
  gl_FragColor=vec4(sum/w,c.y,0.0,1.0);
}`;

const DOWN_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uFirst;
void main(){
  vec3 c=texture2D(tSrc,vUv+uTexel*vec2(-1.0,-1.0)).rgb+texture2D(tSrc,vUv+uTexel*vec2(1.0,-1.0)).rgb+texture2D(tSrc,vUv+uTexel*vec2(-1.0,1.0)).rgb+texture2D(tSrc,vUv+uTexel*vec2(1.0,1.0)).rgb;
  c*=0.25;
  if(uFirst>0.5){
    c=min(c,vec3(24.0));
    float l=dot(c,vec3(0.2126,0.7152,0.0722));
    c*=smoothstep(1.1,2.8,l);
  }
  gl_FragColor=vec4(c,1.0);
}`;

const UP_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tSrc; uniform vec2 uTexel;
void main(){
  vec3 c=texture2D(tSrc,vUv+uTexel*vec2(-0.5,-0.5)).rgb+texture2D(tSrc,vUv+uTexel*vec2(0.5,-0.5)).rgb+texture2D(tSrc,vUv+uTexel*vec2(-0.5,0.5)).rgb+texture2D(tSrc,vUv+uTexel*vec2(0.5,0.5)).rgb;
  gl_FragColor=vec4(c*0.25,1.0);
}`;

const FINAL_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene; uniform sampler2D tAO; uniform sampler2D tBloom;
uniform float uAO; uniform float uBloom; uniform float uDebug;
void main(){
  vec3 c=texture2D(tScene,vUv).rgb;
  float l=dot(c,vec3(0.2126,0.7152,0.0722));
  // occlusion darkens what is lit by the sky, not what glows
  float ao=mix(1.0,texture2D(tAO,vUv).x,uAO*(1.0-smoothstep(1.2,3.5,l)));
  c*=mix(vec3(ao),vec3(1.0),vec3(0.10,0.06,0.0));          // occluded corners keep a little warm bounce
  c+=texture2D(tBloom,vUv).rgb*uBloom;
  gl_FragColor=vec4(c,1.0);
  #include <tonemapping_fragment>
  // grade (display-linear): a touch more contrast and colour, neutral shadows under warm light, vignette
  vec3 g=gl_FragColor.rgb;
  float lum=dot(g,vec3(0.2126,0.7152,0.0722));
  g=mix(vec3(lum),g,1.10);
  g=mix(g,g*g*(3.0-2.0*g),0.12);
  g*=mix(vec3(1.0,0.99,0.985),vec3(1.04,1.0,0.94),smoothstep(0.0,0.45,lum));
  vec2 q=vUv-0.5; g*=1.0-dot(q,q)*0.30;
  gl_FragColor.rgb=max(g,vec3(0.0));
  #include <colorspace_fragment>
  if(uDebug>0.5) gl_FragColor.rgb=uDebug>1.5?texture2D(tBloom,vUv).rgb:vec3(texture2D(tAO,vUv).x);
  gl_FragColor.rgb+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))))-0.5)/255.0;
}`;

export function makePost(renderer) {
  const ext = renderer.extensions;
  if (!renderer.capabilities.isWebGL2 && !ext.has('EXT_color_buffer_half_float')) return null;
  ext.has('EXT_color_buffer_float'); ext.has('EXT_color_buffer_half_float');
  const HF = THREE.HalfFloatType;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh(geo, null);
  quad.frustumCulled = false;
  const cam = new THREE.Camera();
  const mat = (frag, uniforms, extra) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false, ...extra });
  const rt = (w, h, o) => new THREE.WebGLRenderTarget(w, h, { type: HF, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, ...o });

  const sceneRT = rt(4, 4, { samples: 4, depthBuffer: true, depthTexture: new THREE.DepthTexture(4, 4) });
  const aoA = rt(2, 2), aoB = rt(2, 2);
  const MIPS = 5;
  const mips = [];
  for (let i = 0; i < MIPS; i++) mips.push(rt(2, 2));

  const aoMat = mat(AO_FRAG, { tDepth: { value: sceneRT.depthTexture }, uRes: { value: new THREE.Vector2() }, uFull: { value: new THREE.Vector2() }, uProj: { value: new THREE.Vector4() }, uRadius: { value: 1.25 } });
  const blurMat = mat(BLUR_FRAG, { tAO: { value: null }, uDir: { value: new THREE.Vector2() } });
  const downMat = mat(DOWN_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uFirst: { value: 0 } });
  const upMat = mat(UP_FRAG, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } }, { blending: THREE.AdditiveBlending, transparent: true });
  const finalMat = mat(FINAL_FRAG, { tScene: { value: sceneRT.texture }, tAO: { value: aoA.texture }, tBloom: { value: mips[0].texture }, uAO: { value: 0.9 }, uBloom: { value: 0.07 }, uDebug: { value: 0 } }, { toneMapped: true });

  const size = new THREE.Vector2();
  let W = 0, H = 0;
  function fit() {
    renderer.getDrawingBufferSize(size);
    if (size.x === W && size.y === H) return;
    W = size.x; H = size.y;
    sceneRT.setSize(W, H);
    const hw = Math.max(2, W >> 1), hh = Math.max(2, H >> 1);
    aoA.setSize(hw, hh); aoB.setSize(hw, hh);
    for (let i = 0; i < MIPS; i++) mips[i].setSize(Math.max(2, W >> (i + 1)), Math.max(2, H >> (i + 1)));
    aoMat.uniforms.uRes.value.set(hw, hh); aoMat.uniforms.uFull.value.set(W, H);
  }
  function pass(material, target) {
    quad.material = material;
    renderer.setRenderTarget(target);
    renderer.render(quad, cam);
  }

  const api = {
    ao: true, bloom: true,
    debug(v) { finalMat.uniforms.uDebug.value = v; },   // 1: show the occlusion buffer, 2: the bloom buffer
    // afterScene runs right after the scene itself has been drawn (render statistics are still the scene's then)
    render(scene, camera, afterScene) {
      fit();
      const auto = renderer.autoClear;
      renderer.autoClear = true;
      renderer.setRenderTarget(sceneRT);
      renderer.render(scene, camera);
      if (afterScene) afterScene();
      const sm = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      if (api.ao) {
        const pe = camera.projectionMatrix.elements;
        aoMat.uniforms.uProj.value.set(1 / pe[0], 1 / pe[5], camera.near, camera.far);
        pass(aoMat, aoA);
        blurMat.uniforms.tAO.value = aoA.texture; blurMat.uniforms.uDir.value.set(1 / aoA.width, 0); pass(blurMat, aoB);
        blurMat.uniforms.tAO.value = aoB.texture; blurMat.uniforms.uDir.value.set(0, 1 / aoA.height); pass(blurMat, aoA);
      }
      finalMat.uniforms.uAO.value = api.ao ? 0.9 : 0;
      if (api.bloom) {
        let src = sceneRT;
        for (let i = 0; i < MIPS; i++) {
          downMat.uniforms.tSrc.value = src.texture; downMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height); downMat.uniforms.uFirst.value = i === 0 ? 1 : 0;
          pass(downMat, mips[i]);
          src = mips[i];
        }
        renderer.autoClear = false;
        for (let i = MIPS - 2; i >= 0; i--) {
          upMat.uniforms.tSrc.value = mips[i + 1].texture; upMat.uniforms.uTexel.value.set(1 / mips[i + 1].width, 1 / mips[i + 1].height);
          pass(upMat, mips[i]);
        }
        renderer.autoClear = true;
      }
      finalMat.uniforms.uBloom.value = api.bloom ? 0.07 : 0;
      pass(finalMat, null);
      renderer.shadowMap.autoUpdate = sm;
      renderer.autoClear = auto;
    },
  };
  return api;
}
