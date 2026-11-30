// Cielo: el cubo horneado de la Vía Láctea en proyección gnomónica (como un teleobjetivo) centrada en (l, b) galácticas,
// sin nave ni estrellas puntuales: para revisar de cerca nebulosas y polvo. Se ajusta con --eval:
// "window.__zl = 160; window.__zb = -12; window.__zfov = 30; window.__zexp = 1" (grados; exp multiplica el brillo).
D.start({ at: 'umbral' });
D.frames(40, 33);
const T = D.THREE, S = D.scene, r = S.renderer;
const mat = new T.ShaderMaterial({
  uniforms: { uCube: { value: null }, uExp: { value: 1 }, uC: { value: new T.Vector2() }, uF: { value: 30 }, uAsp: { value: 16 / 9 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform samplerCube uCube; uniform float uExp; uniform vec2 uC; uniform float uF; uniform float uAsp; varying vec2 vUv;
    vec3 gd(float l, float b){ return vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b)); }
    void main(){
      float l = radians(uC.x), b = radians(uC.y);
      vec3 f = gd(l, b), e = normalize(vec3(-sin(l), cos(l), 0.0)), n = cross(f, e);
      float t = tan(radians(uF) * 0.5);
      vec2 p = (vUv - 0.5) * 2.0 * vec2(t * uAsp, t);
      vec3 d = normalize(f - p.x * e + p.y * n);   // l crece hacia la izquierda, como en el cielo
      gl_FragColor = vec4(textureCube(uCube, d).rgb * uExp, 1.0);
      #include <colorspace_fragment>
    }`,
  depthTest: false, depthWrite: false, toneMapped: false,
});
const quad = new T.Mesh(new T.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
const sc = new T.Scene(); sc.add(quad);
const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
S.render = function () {
  const u = mat.uniforms;
  u.uCube.value = S.sky.mat.uniforms.uCube.value;
  u.uExp.value = window.__zexp ?? 1; u.uC.value.set(window.__zl ?? 0, window.__zb ?? 0); u.uF.value = window.__zfov ?? 30;
  const w = r.domElement.width / r.getPixelRatio(), h = r.domElement.height / r.getPixelRatio(); u.uAsp.value = w / h;
  r.setRenderTarget(null); r.setViewport(0, 0, w, h);
  r.setScissorTest(false); r.clear(); r.render(sc, cam);
};
const c = document.getElementById('gl'); c.style.position = 'fixed'; c.style.zIndex = '99999'; c.style.left = '0'; c.style.top = '0';
D.frames(4, 33);
