/**
 * Embeddable "Book now" button for salons' existing websites:
 *   <script src="https://APP/widget.js" data-salon="slug" data-label="Book now" data-color="#0e6b6b" async></script>
 * Opens the salon's booking calendar in an overlay iframe.
 */
export function GET() {
  const origin = (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
  const js = `(function(){
  var s=document.currentScript; if(!s) return;
  var slug=(s.getAttribute('data-salon')||'').replace(/[^a-z0-9-]/gi,''); if(!slug) return;
  var color=/^#[0-9a-f]{6}$/i.test(s.getAttribute('data-color')||'')?s.getAttribute('data-color'):'#0e6b6b';
  var label=s.getAttribute('data-label')||'Book now';
  var b=document.createElement('button'); b.type='button'; b.textContent=label;
  b.style.cssText='background:'+color+';color:#fff;border:0;border-radius:10px;padding:12px 20px;font:600 15px system-ui,sans-serif;cursor:pointer';
  b.onclick=function(){
    var o=document.createElement('div'); o.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:12px';
    var w=document.createElement('div'); w.style.cssText='background:#fff;border-radius:16px;width:100%;max-width:560px;height:90vh;overflow:hidden;position:relative';
    var x=document.createElement('button'); x.textContent='\\u00d7'; x.setAttribute('aria-label','Close');
    x.style.cssText='position:absolute;top:6px;right:10px;border:0;background:none;font-size:28px;cursor:pointer;z-index:1';
    var f=document.createElement('iframe'); f.src='${origin}/embed/'+slug; f.title='Book an appointment'; f.style.cssText='border:0;width:100%;height:100%';
    x.onclick=function(){document.body.removeChild(o)}; o.onclick=function(e){if(e.target===o)document.body.removeChild(o)};
    w.appendChild(x); w.appendChild(f); o.appendChild(w); document.body.appendChild(o);
  };
  s.parentNode.insertBefore(b,s);
})();`;
  return new Response(js, { headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } });
}
