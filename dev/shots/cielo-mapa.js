// Cielo: mapa de todo el cielo (proyección equirectangular galáctica, l = 0° al centro y creciendo hacia la izquierda,
// como en los mapas astronómicos) del cubo horneado de la Vía Láctea, visto desde HR 7703. Sin nave ni cabina: sirve
// para revisar el modelo de la galaxia entero de una vez. Con «?exp=2» en --eval (window.__mapExp = 2) se aclara.
D.start({ at: 'umbral' });
D.frames(30, 33);
const T = D.THREE, S = D.scene, r = S.renderer;
const mat = new T.ShaderMaterial({
  uniforms: { uCube: { value: null }, uExp: { value: 1 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform samplerCube uCube; uniform float uExp; varying vec2 vUv;
    void main(){
      float l = (0.5 - vUv.x) * 6.2831853, b = (vUv.y - 0.5) * 3.1415927;
      vec3 d = vec3(cos(b) * cos(l), cos(b) * sin(l), sin(b));
      gl_FragColor = vec4(textureCube(uCube, d).rgb * uExp, 1.0);
      #include <colorspace_fragment>
    }`,
  depthTest: false, depthWrite: false, toneMapped: false,
});
const quad = new T.Mesh(new T.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
const sc = new T.Scene(); sc.add(quad);
const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
S.render = function () {
  mat.uniforms.uCube.value = S.sky.mat.uniforms.uCube.value;
  mat.uniforms.uExp.value = window.__mapExp ?? 1;
  r.setRenderTarget(null); r.setViewport(0, 0, r.domElement.width / r.getPixelRatio(), r.domElement.height / r.getPixelRatio());
  r.setScissorTest(false); r.clear(); r.render(sc, cam);
};
const c = document.getElementById('gl'); c.style.position = 'fixed'; c.style.zIndex = '99999'; c.style.left = '0'; c.style.top = '0';
D.frames(4, 33);
