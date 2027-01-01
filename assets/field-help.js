/* Browser-only hints. Never write a field, intercept submission or store user values. */
(() => {
  const errors = new WeakMap()
  let sequence = 0
  const numeric = 'input[type=number]'
  const phone = matchMedia('(max-width:700px)')
  function explain(el) {
    const v = el.validity
    if (v.badInput) return el.type === 'date' ? '請填完整的年、月、日。' : '請輸入數字，並檢查小數點位置。'
    if (v.valueMissing) return el.type==='checkbox' ? '請先確認此項。' : el.matches('select') ? '請選擇一項。' : '請填寫此欄。'
    if (v.tooShort) return '請至少填寫 '+el.minLength+' 個字。'
    if (!el.value) return ''
    if (v.rangeUnderflow) return '請輸入大於或等於 '+el.min+' 的數字。'
    if (v.rangeOverflow) return '請輸入小於或等於 '+el.max+' 的數字。'
    if (el.id==='marketPageInput' && v.stepMismatch) return '頁碼請填整數。'
    if (el.id==='loan-field-4' && !/^\d+$/.test(el.value)) return '年齡請填整數。'
    if (el.matches('.custom-input[type=date]')) {
      const dates = document.querySelectorAll('.custom-input[type=date]')
      if (dates.length===2 && el===dates[1] && dates[0].value && el.value<dates[0].value)
        return '出售或轉讓日不能早於取得或簽約日。'
    }
    if (!el.matches(numeric)) return ''
    const n=el.valueAsNumber
    if (el.matches('.custom-input')) {
      const label=el.closest('.input-wrapper')?.querySelector('label')?.textContent || ''
      if (label.includes('物價漲幅')) return n<=-100 ? '物價漲幅請填大於 -100 的數字。' : ''
      if (label.includes('服務費率') && (n<0 || n>100)) return '請填 0 至 100 的費率。'
      if (n<0 || n>Number.MAX_SAFE_INTEGER/10000) return '請填非負數，並確認金額單位與位數。'
    }
    return ''
  }
  function render(el) {
    let existing=errors.get(el)
    const text=phone.matches ? explain(el) : ''
    if (!text && !existing) return
    if (!existing) {
      const message=document.createElement('span')
      message.className='x3-error'
      message.id='field-hint-'+(++sequence)
      message.setAttribute('role','alert')
      const target=el.closest('.hg-input') || (el.nextElementSibling?.matches('.unit-tag') ? el.nextElementSibling : el)
      target.after(message)
      existing={message,described:el.getAttribute('aria-describedby')}
      errors.set(el,existing)
    }
    if (text) {
      existing.message.textContent=text
      el.setAttribute('aria-describedby',[existing.described,existing.message.id].filter(Boolean).join(' '))
    } else {
      existing.message.remove()
      if (existing.described) el.setAttribute('aria-describedby',existing.described)
      else el.removeAttribute('aria-describedby')
      errors.delete(el)
    }
  }
  function update(event) {
    const el=event.target
    if (!el.matches?.('input,select,textarea') || !el.validity) return
    render(el)
    if (el.id==='marketPageInput' && event.type==='change' && errors.has(el)) {
      // The existing pager clamps the page and redraws itself on change.
      const old=errors.get(el)
      requestAnimationFrame(()=>{
        const field=document.getElementById('marketPageInput')
        if (!field || field===el || !old.message.textContent) return
        field.after(old.message)
        field.setAttribute('aria-describedby',old.message.id)
        errors.set(field,old)
      })
    }
    if (el.matches('.custom-input[type=date]')) {
      const last=document.querySelectorAll('.custom-input[type=date]')[1]
      if (last && el!==last) render(last)
    }
  }
  for (const kind of ['input','change','invalid','focusout']) document.addEventListener(kind,update,true)
  document.addEventListener('click',event=>{
    if (event.target.closest('#btnReset,#btnDemo,.mobile-demo,.mobile-clear,.action-btn.ghost')) {
      requestAnimationFrame(()=>document.querySelectorAll('input,select,textarea').forEach(el=>{if(errors.has(el))render(el)}))
    }
  })
})()

// Keep the reserved strip stable as the matching in-page contact crosses its edge.
;(()=>{
  const phone=matchMedia('screen and (max-width:700px)'),root=document.documentElement,vv=window.visualViewport
  const dock='.mobile-actions a,.hg-global-actions a:last-child,#atlasActions .brand-consult,#app .next-steps a:last-child'
  let links=[],pending=false
  function sync(){
    const active=phone.matches
    root.toggleAttribute('data-short-view',active&&(vv?.height??innerHeight)<500)
    const x=vv?.offsetLeft||0,y=vv?.offsetTop||0
    const bottom=Math.min(y+(vv?.height??innerHeight),document.body.getBoundingClientRect().bottom)
    const visible=active&&links.some(el=>{
      const r=el.getBoundingClientRect(),l=Math.max(x,r.left),t=Math.max(y,r.top)
      const right=Math.min(x+(vv?.width??innerWidth),r.right),b=Math.min(bottom,r.bottom)
      // Only step aside once the in-page link is a comfortable thumb target on its own.
      if(right<=l||b-t<Math.min(44,r.height)-.01||el.closest('[inert]'))return false
      return el.contains(document.elementFromPoint((l+right)/2,(t+b)/2))
    })
    root.toggleAttribute('data-inline-contact',visible)
  }
  function refresh(){
    pending=false
    const targets=new Set([...document.querySelectorAll(dock)].map(e=>e.href))
    links=targets.size?[...document.links].filter(e=>targets.has(e.href)&&!e.matches(dock)&&!e.matches('.brand-consult')):[]
    sync()
  }
  function init(){
    refresh()
    document.addEventListener('scroll',sync,{capture:true,passive:true})
    for(const target of [window,vv])target?.addEventListener('resize',sync)
    vv?.addEventListener('scroll',sync)
    new MutationObserver(()=>{
      if(!pending){pending=true;requestAnimationFrame(refresh)}
    }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['href','hidden','open']})
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true})
  else init()
})()
