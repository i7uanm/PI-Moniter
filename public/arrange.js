// Compact mode packs the longest dependency path first, then puts other
// cards near their closest already placed inputs/outputs.
export function compactGrid(graph, width, height, positions, W, H, DX, DY) {
  const n=graph.rows.length;
  let cols=1,best=0;
  for(let k=1;k<=n;k++){
    const scale=Math.min((width-44)/((k-1)*DX+W),(height-38)/((Math.ceil(n/k)-1)*DY+H));
    if(scale>best){best=scale;cols=k;}
  }
  const cells=Array.from({length:Math.ceil(n/cols)*cols},(_,i)=>{
    const y=Math.floor(i/cols);
    return {x:(y%2?cols-1-i%cols:i%cols)*DX,y:y*DY};
  });
  const pending=new Set(graph.rows);
  const neighbors=r=>[...r.incoming.map(e=>e.a),...r.outgoing.map(e=>e.b)];
  while(pending.size){
    let end=null;
    for(const r of pending)if(!end||r.depth>end.depth)end=r;
    const path=[];
    while(end&&pending.delete(end)){
      path.unshift(end);
      end=end.incoming.map(e=>e.a).filter(p=>pending.has(p)).sort((a,b)=>b.depth-a.depth)[0];
    }
    for(const r of path){
      const refs=neighbors(r).map(n=>positions.get(n.id)).filter(Boolean);
      let score=Infinity,index=0;
      if(refs.length&&path.length<graph.layers.length){
        for(let i=0;i<cells.length;i++){
          const c=cells[i];
          const dist=refs.reduce((s,p)=>s+Math.abs(c.x-p.x)/DX+Math.abs(c.y-p.y)/DY,0);
          if(dist<score){score=dist;index=i;}
        }
      }
      positions.set(r.id,cells.splice(index,1)[0]);
    }
  }
  return cols;
}

// Keep every dependency moving left to right. Alternating ordering sweeps
// group sibling branches by the positions of their inputs and merges.
export function orderedLayers(graph,positions,DX,DY){
  const layers=graph.layers.map(layer=>layer.slice());
  const ranks=new Map();
  const index=layer=>layer.forEach((r,i)=>ranks.set(r,(i-(layer.length-1)/2)));
  layers.forEach(index);
  for(let pass=0;pass<6;pass++){
    const back=pass%2===0;
    for(const layer of back?layers.slice().reverse():layers){
      const score=new Map();
      for(const row of layer){
        const refs=back?row.outgoing.map(e=>e.b):row.incoming.map(e=>e.a);
        score.set(row,refs.length?refs.reduce((s,r)=>s+ranks.get(r),0)/refs.length:ranks.get(row));
      }
      layer.sort((a,b)=>score.get(a)-score.get(b));
      index(layer);
    }
  }
  layers.forEach((layer,i)=>layer.forEach(r=>positions.set(r.id,{x:i*DX,y:ranks.get(r)*DY})));
  return layers.length;
}
