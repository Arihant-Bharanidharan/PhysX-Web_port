const f = Math.fround;
const v = (x,y,z) => [f(x),f(y),f(z)];
const add = (a,b) => v(a[0]+b[0],a[1]+b[1],a[2]+b[2]);
const sub = (a,b) => v(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const neg = a => v(-a[0],-a[1],-a[2]);
const mul = (a,s) => v(a[0]*s,a[1]*s,a[2]*s);
const dot = (a,b) => f(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]);
const cross = (a,b) => v(a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]);
const n2 = a => dot(a,a);
const len = a => Math.fround(Math.sqrt(n2(a)));
const norm = a => { const l=len(a); return l > 0 ? mul(a,f(1/l)) : v(0,0,0); };
const finite = a => a.every(Number.isFinite);
const qrotY = (p, q) => { const [x,y,z]=p, [qx,qy,qz,qw]=q; const tx=2*(qy*z-qz*y), ty=2*(qz*x-qx*z), tz=2*(qx*y-qy*x); return v(x+qw*tx+(qy*tz-qz*ty),y+qw*ty+(qz*tx-qx*tz),z+qw*tz+(qx*ty-qy*tx)); };
const qIdentity=[0,0,0,1], qQuarterY=[0,Math.SQRT1_2,0,Math.SQRT1_2];
const fixtures=[
  {name:"crossing-forward", capsule:[0,0,0], halfHeight:1.1, rotation:qQuarterY, order:"capsule/box"},
  {name:"crossing-reverse", capsule:[0,0,0], halfHeight:1.1, rotation:qQuarterY, order:"box/capsule"},
  {name:"centerline-inside-forward", capsule:[0,0,0], halfHeight:0.1, rotation:qIdentity, order:"capsule/box"},
  {name:"centerline-inside-reverse", capsule:[0,0,0], halfHeight:0.1, rotation:qIdentity, order:"box/capsule"},
];
function support(p0,p1,ext,d) {
  const a = dot(p0,d) > dot(p1,d) ? p0 : p1;
  const b = v(d[0] < 0 ? ext[0] : -ext[0], d[1] < 0 ? ext[1] : -ext[1], d[2] < 0 ? ext[2] : -ext[2]);
  return {m:sub(a,b),a,b};
}
function line(s) {
  const a=s[0].m,b=s[1].m,ab=sub(b,a),ao=neg(a);
  if(dot(ab,ao)>0){let d=cross(cross(ab,ao),ab); if(n2(d)<1e-20)d=ao; return {count:2,d};}
  return {count:1,d:ao};
}
function triangle(s) {
  const a=s[0].m,b=s[1].m,c=s[2].m,ab=sub(b,a),ac=sub(c,a),ao=neg(a),abc=cross(ab,ac);
  if(dot(cross(abc,ac),ao)>0){
    if(dot(ac,ao)>0){s[1]=s[2]; const d0=cross(cross(ac,ao),ac); return {count:2,d:n2(d0)<1e-20?ao:d0};}
    const r=line(s); return r;
  }
  if(dot(cross(ab,abc),ao)>0) return line(s);
  if(dot(abc,ao)>0) return {count:3,d:abc};
  const old=s[1]; s[1]=s[2]; s[2]=old; return {count:3,d:neg(abc)};
}
function gjk(fix){
  const axis=qrotY([1,0,0],fix.rotation), p0=mul(axis,-fix.halfHeight), p1=mul(axis,fix.halfHeight), ext=v(.75,.75,.75);
  let d=norm(neg(v(0,0,0))), s=[], count=0;
  if(n2(d)<1e-20)d=v(1,0,0);
  const log=[];
  for(let it=0;it<32;it++){
    const p=support(p0,p1,ext,d), sd=dot(p.m,d); if(sd < -1e-7) break;
    for(let i=Math.min(count,3);i>0;i--)s[i]=s[i-1]; s[0]=p; count=Math.min(count+1,4);
    const before=count; let decision=0;
    if(count===1)d=neg(s[0].m),decision=30;
    else if(count===2){const r=line(s);count=r.count;d=r.d;decision=1;}
    else if(count===3){const r=triangle(s);count=r.count;d=r.d;decision=5;}
    else { const a=s[0].m,b=s[1].m,c=s[2].m,e=s[3].m;
      const outside=(aa,bb,cc,opp)=>{let n=cross(sub(bb,aa),sub(cc,aa));if(dot(n,sub(opp,aa))>0)n=neg(n);return dot(n,neg(aa))>1e-7;};
      if(outside(a,b,c,e)){s=s.slice(0,3);count=3;const r=triangle(s);count=r.count;d=r.d;}
      else if(outside(a,c,e,b)){s=[s[0],s[2],s[3]];count=3;const r=triangle(s);count=r.count;d=r.d;}
      else if(outside(a,e,b,c)){s=[s[0],s[3],s[1]];count=3;const r=triangle(s);count=r.count;d=r.d;}
      else { log.push({iteration:it+1,before,after:count,decision:100,direction:d}); return {p0,p1,ext,simplex:s.slice(0,count),log,status:"OVERLAP_REQUIRES_EPA"}; }
    }
    log.push({iteration:it+1,before,after:count,decision,direction:d});
    if(n2(d)<1e-20) return {p0,p1,ext,simplex:s.slice(0,count),log,status:"OVERLAP_REQUIRES_EPA"};
  }
  return {p0,p1,ext,simplex:s.slice(0,count),log,status:"OVERLAP_REQUIRES_EPA"};
}
function validateTetra(t){
  const faces=[[0,1,2],[0,3,1],[0,2,3],[1,3,2]], out=[];
  for(const [i,j,k] of faces){let a=t[i].m,b=t[j].m,c=t[k].m,n=cross(sub(b,a),sub(c,a)), l2=n2(n);if(!finite(n)||l2<=1e-10)return {valid:false,reason:"DEGENERATE_FACE"}; n=mul(n,f(1/Math.sqrt(l2))); let dist=dot(n,a);if(dist<0){n=neg(n);dist=-dist;} if(!finite(n)||!Number.isFinite(dist)||dist<-1e-6)return {valid:false,reason:"INVALID_FACE_DISTANCE"};if(dot(n,neg(a))>1e-5)return {valid:false,reason:"ORIGIN_OUTSIDE_FACE"};out.push({n,dist});}
  return {valid:true,faces:out};
}
function bootstrap(g){
  const [m0,m1,m2]=g.simplex, e0=sub(m1.m,m0.m),e1=sub(m2.m,m0.m), raw=cross(e0,e1), rawL=len(raw), n=norm(raw);
  const directions=[n,neg(n),norm(cross(n,e0)),neg(norm(cross(n,e0))),norm(cross(n,e1)),neg(norm(cross(n,e1))),norm(e0),neg(norm(e0)),norm(e1),neg(norm(e1))];
  const rows=[];
  if(!finite(raw)||n2(raw)<=1e-6)return {status:"DEGENERATE_TRIANGLE",normal:raw,normalLength:rawL,normalLengthSquared:n2(raw),edge0:e0,edge1:e1,candidates:rows,nativeEpaInit:"expandTriangle rejected: addFacet(0,1,2) is degenerate"};
  for(let i=0;i<directions.length;i++){
    const d=directions[i], p=support(g.p0,g.p1,g.ext,d), ds=g.simplex.map(x=>len(sub(p.m,x.m))), dup=ds.some(x=>x<=1e-6), vol=f(dot(sub(p.m,m0.m),raw));
    let tetra={valid:false,reason:dup?"DUPLICATE":"COPLANAR"}; if(!dup&&Math.abs(vol)>1e-6)tetra=validateTetra([m0,m1,m2,p]);
    const row={index:i,direction:d,A3:p.a,B3:p.b,M3:p.m,relationError:len(sub(p.m,sub(p.a,p.b))),distances:ds,duplicate:dup,volume6:vol,tetraValid:tetra.valid,reason:tetra.reason}; rows.push(row); if(tetra.valid)return {status:"BOOTSTRAP_SUCCESS",normal:raw,normalLength:rawL,normalLengthSquared:n2(raw),edge0:e0,edge1:e1,candidates:rows,accepted:row,tetra:[m0,m1,m2,p]};
  }
  return {status:"NO_VALID_CANDIDATE",normal:raw,normalLength:rawL,normalLengthSquared:n2(raw),edge0:e0,edge1:e1,candidates:rows,nativeEpaInit:"expandTriangle: two back-to-back facets from the terminal triangle; no fourth support query"};
}
for(const fix of fixtures){const g=gjk(fix), b=g.simplex.length===3?bootstrap(g):{status:"NOT_NEEDED"};console.log(JSON.stringify({fixture:fix.name,status:g.status,simplexSize:g.simplex.length,terminal:g.simplex.map(x=>({M:x.m,A:x.a,B:x.b})),trace:g.log,bootstrap:b},null,2));}
