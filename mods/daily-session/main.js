import { View, div, svg, image as nativeImage } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { terminals, focused, agents, theme, props, readTextFile, writeTextFile, exec, home, openOverlay, closeOverlay, checking, window } from "herdr";
import { statusChip } from "./status.js";

const icon = (name, size=14) => svg(`mods/daily-session/${name}.svg`).size(size).flex_none();
const stamp = value => { const d = new Date(value); return isNaN(+d) ? "" : d.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}); };
const firstLine = s => String(s ?? "").split("\n")[0].trim();
const textOf = m => (m?.content ?? []).filter(x => x.type === "text").map(x => x.text ?? "").join("\n");
const terminalSession = () => {
 const f=focused(); const address=f?.agent || f?.terminal;
 const term=terminals().find(x => x.address===address || x.address===f?.terminal);
 return term?.labels?.["pi.session"] || null;
};
function activeEntries(raw) {
 const entries=raw.split("\n").filter(Boolean).flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
 const byId=new Map(entries.filter(e=>e.type==="message").map(e=>[e.id,e]));
 let cur=[...entries].reverse().find(e=>e.type==="message"), active=[]; const seen=new Set();
 while(cur && !seen.has(cur.id)){seen.add(cur.id);active.push(cur);cur=byId.get(cur.parentId)}
 return {entries, active:active.reverse()};
}
function sessionPath(path) { return path?.startsWith("/") ? path : path ? `${home()}/${path}` : null; }
function card(t,label,value) { return v_flex().gap(4).child(div().text_size(10).text_color(t.dim).child(label)).child(div().text_size(12).text_color(t.foreground).child(value || "Nog niet beschikbaar")); }

export default class DailySession extends View {
 init(_p,cx) {
  this.tab="session"; this.scroll=ScrollHandle.new(); this.file=null; this.rows=[]; this.shots=[]; this.loading=false; this.expanded=null; this.summary=null; this.error=null; this.shotsRoot=null; this.refresh(cx);
  if(!checking()) cx.timer.every(1200,cx=>this.refresh(cx));
 }
 refresh(cx,force=false) {
  const path=sessionPath(terminalSession());
  if(path===this.file && this.loading && !force)return;
  if(path!==this.file){this.file=path;this.rows=[];this.summary=null;this.error=null;}
  if(!path){this.rows=[];cx.notify();return;}
  this.loading=true;
  cx.spawn(async cx=>{
   try {
    const raw=await readTextFile(path); if(!raw) throw new Error("Sessie niet gevonden");
    const parsed=activeEntries(raw); this.rows=parsed.active; this.sessionName=parsed.entries.filter(e=>e.type==="session_info").at(-1)?.name || "Sessie";
    await this.loadShots(path,parsed.active,focused()?.cwd || path.slice(0,path.lastIndexOf("/")));
    const prompts=parsed.active.filter(e=>e.message?.role==="user");
    const key=`daily-session.summary.${path}`, cached=JSON.parse(localStorage.getItem(key)||"null");
    if(cached && !force && (prompts.length-cached.count<3)){this.summary=cached.summary;}
    else if(prompts.length && window()?.visible!==false && !checking()){
     const prompt=`Vat deze pi-sessie in de taal van de eerste gebruikersprompt samen. Geef uitsluitend JSON met goal, now, next, refs (array), links (array met url en tijd). Goal, huidige stand en volgende stap kort.\n${parsed.active.slice(-30).map(e=>`${e.message?.role}: ${textOf(e.message)}`).join("\n")}`;
     let out=await exec("pi",["-p","--no-session","--no-tools","--model","anthropic/claude-haiku-5-5",prompt],{timeout:60000});
     if(out.code!==0){const err=out.stderr||out.stdout;if(/usage|rate.?limit/i.test(err))out=await exec("pi",["-p","--no-session","--no-tools","--model","openai-codex/gpt-6-luna","--thinking","low",prompt],{timeout:60000});}
     if(out.code===0){const body=out.stdout.replace(/^.*?\{/s,"{");try{this.summary=JSON.parse(body);localStorage.setItem(key,JSON.stringify({summary:this.summary,count:prompts.length}));}catch{}}
    }
   } catch(e){this.error=String(e?.message||e);} finally{this.loading=false;cx.notify();}
  });
 }
 async loadShots(path,rows,cwd) {
  try {
   const rootResult=await exec("git",["rev-parse","--show-toplevel"],{cwd});
   const root=rootResult.code===0?rootResult.stdout.trim():cwd; this.shotsRoot=`${root}/.screenshots`;
   const listing=await exec("find",[this.shotsRoot,"-maxdepth","1","-type","f","-name","*.png"],{});
   const images=listing.code===0?listing.stdout.trim().split("\n").filter(Boolean):[]; const shots=[];
   for(const image of images){const md=image.replace(/\.png$/,".md"), note=await readTextFile(md); if(!note)continue;
    const title=note.match(/^title:\s*(.+)$/m)?.[1]?.trim()||image.split("/").at(-1).replace(/\.png$/,""), session=note.match(/^session:\s*(.+)$/m)?.[1]?.trim();
    const date=image.split("/").at(-1).match(/^(\d{4}-\d\d-\d\d-\d\d\d\d)/)?.[1];
    shots.push({image,title,session,note:note.split("---").slice(2).join("---").trim(),date});
   }
   this.shots=shots.sort((a,b)=>b.image.localeCompare(a.image));
  }catch{this.shots=[];}
 }
 openShot(shot){openOverlay({mod:"daily-session",kind:"dialog",width:900,height:700,props:{view:"shot",shot}});}
 compare(){const selected=this.shots.filter(s=>this.selected?.includes(s.image)); if(selected.length===2)openOverlay({mod:"daily-session",kind:"dialog",width:900,height:700,props:{view:"compare",shots:selected}});}
 render(cx){
  const t=theme(), p=props() || {};
  if(p.view==="shot"||p.view==="compare") return this.renderOverlay(t,p);
  if(!this.file)return v_flex().size_full().p(14).gap(8).child(div().text_size(12).text_color(t.muted).child("Deze agent heeft nog geen sessielabel. Start pi opnieuw of typ /reload."));
  const turns=this.rows.filter(e=>["user","assistant"].includes(e.message?.role));
  const summary=this.summary||{}; const list=[]; let prev=0;
  for(const entry of [...turns].reverse()){
   const time=Date.parse(entry.timestamp)||0, role=entry.message.role; if(prev&&prev-time>=600000)list.push(h_flex().items_center().gap(8).py(5).text_size(10).text_color(t.dim).child(div().flex_1().h(1).bg(t.border)).child(`Pauze · ${Math.round((prev-time)/60000)}m`).child(div().flex_1().h(1).bg(t.border)));
   prev=time;
   const content=textOf(entry.message), title=firstLine(content)|| (entry.message.content?.some(x=>x.type==="image")?"Afbeelding":"Gesprek samengevat"), expanded=this.expanded===entry.id;
   list.push(v_flex().id(`turn-${entry.id}`).gap(5).py(7).border_b_1().border_color(t.border).child(h_flex().items_center().gap(7).child(div().text_size(10).font_medium().text_color(role==="user"?t.foreground:t.muted).child(role==="user"?"Jij":"Agent")).child(div().text_size(10).text_color(t.dim).child(stamp(entry.timestamp))).child(div().flex_1()).when(entry.message.content?.some(x=>x.type==="toolCall"),e=>e.child(div().text_size(10).text_color(t.dim).child("Tool")))).child(div().text_size(12).text_color(t.foreground).child(expanded?content:title)).on_click((_e,cx)=>{this.expanded=expanded?null:entry.id;cx.notify();}));
  }
  for(const shot of this.shots.filter(s=>s.session&&this.file.includes(s.session))){list.push(h_flex().items_center().gap(8).py(6).cursor_pointer().on_click(()=>this.openShot(shot)).child(div().w(54).h(36).rounded(5).bg(t.raised).child(" ")).child(v_flex().gap(2).child(div().text_size(10).text_color(t.dim).child(shot.date||"Shot")).child(div().text_size(12).text_color(t.foreground).child(shot.title))).child(div().flex_1()).child(div().text_size(11).text_color(t.muted).child(shot.note)));}
  return v_flex().id("daily-session-root").size_full().min_h(0).bg(t.background).text_color(t.foreground).children([
   h_flex().flex_none().h(38).px(12).items_center().gap(12).border_b_1().border_color(t.border).children([... ["session","shots"].map(tab=>div().id(`tab-${tab}`).h_full().items_center().text_size(12).font_medium().text_color(this.tab===tab?t.foreground:t.muted).border_b_1().border_color(this.tab===tab?t.accent:"#00000000").cursor_pointer().on_click((_e,cx)=>{this.tab=tab;cx.notify();}).child(tab==="session"?"Sessie":"Shots")),div().flex_1(),div().cursor_pointer().tooltip("Vernieuw samenvatting").on_click((_e,cx)=>this.refresh(cx,true)).child(icon("refresh"))]),
   this.tab==="session"?v_flex().flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(12).gap(10).children([
    v_flex().gap(8).p(11).rounded(9).bg(t.raised).children([h_flex().items_center().gap(6).child(div().flex_1().text_size(12).font_semibold().child(this.sessionName||"Sessie")).child(statusChip(t,agents().find(a=>a.address===focused()?.agent)?.status||"idle",{compact:true})),card(t,"Doel",summary.goal),card(t,"Waar het staat",summary.now),card(t,"Volgende stap",summary.next),h_flex().gap(5).children((summary.refs||[]).map(r=>div().px(7).py(3).rounded_full().bg(t.surface).text_size(10).text_color(t.accent).child(String(r)))),...(summary.links||[]).map(l=>h_flex().gap(5).text_size(10).children([div().text_color(t.foreground).child(l.url||l),div().text_color(t.dim).child(l.time||"")]))]),
    ...list
   ]):v_flex().flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(6).children([
    h_flex().items_center().children([div().flex_1().text_size(12).font_medium().child(`${this.shots.length} shots`),div().text_size(11).text_color(t.accent).cursor_pointer().on_click((_e,cx)=>{this.compare();cx.notify();}).child("Vergelijk")]),
    ...this.shots.map(s=>h_flex().id(`shot-${s.image}`).items_center().gap(8).p(7).rounded(7).hover(e=>e.bg(t.hover)).cursor_pointer().on_click(()=>this.openShot(s)).on_mouse_down("right",(_e,cx)=>{this.contextShot=s;cx.notify();}).children([div().w(78).h(52).rounded(5).bg(t.raised).child(" "),v_flex().gap(3).children([div().text_size(12).text_color(t.foreground).child(s.title),div().text_size(10).text_color(t.dim).child(s.date||""),div().text_size(11).text_color(t.muted).child(s.note)]),div().flex_1(),div().text_size(11).text_color(t.accent).on_click((_e,cx)=>{this.selected??=[];this.selected=this.selected.includes(s.image)?this.selected.filter(x=>x!==s.image):[...this.selected,s.image];cx.notify();}).child(this.selected?.includes(s.image)?"✓":"+")])),
    ...(this.contextShot?[h_flex().gap(8).children(["Toon in Finder","Kopieer pad","Bewaar"].map((label,i)=>div().text_size(10).cursor_pointer().on_click(async(_e,cx)=>{if(i===2){const md=this.contextShot.image.replace(/\.png$/,".md"),old=await (await import("herdr")).readTextFile(md);if(old)await (await import("herdr")).writeTextFile(md,old.replace(/^(---\n)/,"$1keep: true\n"),old);}this.contextShot=null;cx.notify();}).child(label)))]:[])
   ])
  ]);
 }
 renderOverlay(t,p){
  const close=()=>closeOverlay(p.overlay); const image=s=>div().flex_1().min_h(0).bg(t.background).items_center().justify_center().child(nativeImage(s.image).max_w_full().max_h_full());
  if(p.view==="shot")return v_flex().size_full().p(12).gap(8).children([h_flex().items_center().children([div().flex_1().text_size(13).font_medium().child(p.shot.title),div().cursor_pointer().on_click(close).child("×")]),image(p.shot),div().text_size(11).text_color(t.muted).child(p.shot.note)]);
  return v_flex().size_full().p(12).gap(8).children([h_flex().items_center().children([div().flex_1().text_size(13).child(`${p.shots[0].title} · ${p.shots[0].date} / ${p.shots[1].date}`),div().cursor_pointer().on_click(close).child("×")]),h_flex().flex_1().min_h(0).children([image(p.shots[0]),image(p.shots[1])]),div().text_size(11).text_color(t.muted).child("Vergelijking")]);
 }
}
