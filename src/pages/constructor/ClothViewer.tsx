import {useEffect,useRef,useState} from "react";
import type {Mesh} from "./constructorData.mjs";
const V=`attribute vec3 aPosition,aNormal;uniform float angle,pitch,scale,aspect;uniform vec3 color;varying vec3 shade;void main(){float c=cos(angle),s=sin(angle),cp=cos(pitch),sp=sin(pitch);float x=aPosition.x*c+aPosition.y*s,y=-aPosition.x*s+aPosition.y*c,z=aPosition.z-94.;float yy=z*cp-y*sp,dep=y*cp+z*sp;gl_Position=vec4(x*scale/aspect,yy*scale,dep/300.,1.);vec3 n=normalize(vec3(aNormal.x*c+aNormal.y*s,aNormal.z*cp-(-aNormal.x*s+aNormal.y*c)*sp,(-aNormal.x*s+aNormal.y*c)*cp+aNormal.z*sp));shade=color*(.74+.23*abs(dot(n,normalize(vec3(-.36,.65,-.68))))+.10*abs(dot(n,normalize(vec3(.8,.15,-.55)))));}`;
const F=`precision mediump float;varying vec3 shade;void main(){gl_FragColor=vec4(shade,1.);}`;
export default function ClothViewer({meshes}:{meshes:Mesh[]}){
  const canvas=useRef<HTMLCanvasElement>(null),view=useRef({angle:.3,pitch:0,zoom:1}),drawRef=useRef<()=>void>(()=>{});
  const [error,setError]=useState("");
  useEffect(()=>{
    const cv=canvas.current;if(!cv)return;
    const gl=cv.getContext("webgl",{antialias:true});if(!gl){setError("WebGL недоступен на этом устройстве.");return;}
    const shaders:WebGLShader[]=[], buffers:WebGLBuffer[]=[];
    let prog:WebGLProgram|null=null;
    let observer:ResizeObserver|undefined;
    const cleanup=()=>{observer?.disconnect();for(const b of buffers)gl.deleteBuffer(b);for(const s of shaders)gl.deleteShader(s);if(prog)gl.deleteProgram(prog);drawRef.current=()=>{};};
    try{
      const shader=(type:number,src:string)=>{const s=gl.createShader(type);if(!s)throw Error();shaders.push(s);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error();return s;};
      prog=gl.createProgram();if(!prog)throw Error();gl.attachShader(prog,shader(gl.VERTEX_SHADER,V));gl.attachShader(prog,shader(gl.FRAGMENT_SHADER,F));gl.linkProgram(prog);if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw Error();gl.useProgram(prog);
      const position=gl.getAttribLocation(prog,"aPosition"),normal=gl.getAttribLocation(prog,"aNormal"),uniform=Object.fromEntries(["angle","pitch","scale","aspect","color"].map(k=>[k,gl.getUniformLocation(prog!,k)]));
      const buffer=(data:Float32Array|Uint16Array,target:number)=>{const b=gl.createBuffer();if(!b)throw Error();buffers.push(b);gl.bindBuffer(target,b);gl.bufferData(target,data,gl.STATIC_DRAW);return b;};
      const gpu=meshes.map(m=>({v:buffer(new Float32Array(m.v),gl.ARRAY_BUFFER),n:buffer(new Float32Array(m.n),gl.ARRAY_BUFFER),f:buffer(new Uint16Array(m.f),gl.ELEMENT_ARRAY_BUFFER),color:m.color,count:m.f.length}));
      const draw=()=>{const rect=cv.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);cv.width=Math.max(1,Math.round(rect.width*dpr));cv.height=Math.max(1,Math.round(rect.height*dpr));const aspect=cv.width/cv.height;gl.viewport(0,0,cv.width,cv.height);gl.clearColor(.12,.18,.22,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);gl.useProgram(prog);const v=view.current;gl.uniform1f(uniform.angle,v.angle);gl.uniform1f(uniform.pitch,v.pitch);gl.uniform1f(uniform.scale,v.zoom*Math.min(1,aspect/.85)/37);gl.uniform1f(uniform.aspect,aspect);for(const m of gpu){gl.bindBuffer(gl.ARRAY_BUFFER,m.v);gl.enableVertexAttribArray(position);gl.vertexAttribPointer(position,3,gl.FLOAT,false,0,0);gl.bindBuffer(gl.ARRAY_BUFFER,m.n);gl.enableVertexAttribArray(normal);gl.vertexAttribPointer(normal,3,gl.FLOAT,false,0,0);gl.uniform3fv(uniform.color,m.color);gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,m.f);gl.drawElements(gl.TRIANGLES,m.count,gl.UNSIGNED_SHORT,0);}};
      drawRef.current=draw;observer=new ResizeObserver(draw);observer.observe(cv);draw();
      const loss=(e:Event)=>{e.preventDefault();setError("3D-контекст потерян. Переключите вкладку и вернитесь.");};
      cv.addEventListener("webglcontextlost",loss);return()=>{cv.removeEventListener("webglcontextlost",loss);cleanup();};
    }catch{cleanup();setError("Не удалось отобразить проверенную сетку.");}
  },[meshes]);
  const drag=useRef<{x:number;y:number}|null>(null);
  function setPose(angle:number,zoom=1){view.current={angle,pitch:0,zoom};drawRef.current();}
  return <div>{error?<p role="alert">{error}</p>:<canvas ref={canvas} className="gc-canvas" aria-label="3D-модель футболки на манекене" onPointerDown={e=>{drag.current={x:e.clientX,y:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(!drag.current)return;view.current.angle+=(e.clientX-drag.current.x)*.009;view.current.pitch=Math.max(-.65,Math.min(.65,view.current.pitch+(e.clientY-drag.current.y)*.007));drag.current={x:e.clientX,y:e.clientY};drawRef.current();}} onPointerUp={()=>drag.current=null} onPointerCancel={()=>drag.current=null}/>}
  <div className="gc-controls"><button onClick={()=>setPose(0)}>Спереди</button><button onClick={()=>setPose(Math.PI/2)}>Сбоку</button><button onClick={()=>setPose(Math.PI)}>Сзади</button><button onClick={()=>{view.current.zoom=Math.min(2.3,view.current.zoom*1.2);drawRef.current();}}>+</button><button onClick={()=>{view.current.zoom=Math.max(.6,view.current.zoom/1.2);drawRef.current();}}>−</button><button onClick={()=>setPose(.3)}>Сброс</button></div></div>;
}
