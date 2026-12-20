// Shared validator for the local-only source payload. Never parse or run the text.
export function validCode(code){
  const text=s=>typeof s==='string'&&s.length<=4194304&&s.trim()!==''&&!s.includes('\0');
  return !!code&&typeof code==='object'&&!Array.isArray(code)&&
    Object.keys(code).every(k=>['instance','script','origin'].includes(k))&&
    (code.instance!==undefined||code.script!==undefined)&&
    (code.instance===undefined||text(code.instance))&&
    (code.script===undefined?code.origin===undefined:
      text(code.script)&&['provided','file','matched','different'].includes(code.origin));
}
