// All coordinates are viewport CSS pixels, including on high-DPI displays.
export function selectPosition(rect,menuHeight,viewport,{gap=7,padding=12,maxHeight=370}={}){
  const width=Math.max(1,Math.min(Math.max(rect.width,240),viewport.width-2*padding));
  const naturalHeight=Math.max(1,Math.min(menuHeight,maxHeight));
  const below=Math.max(0,viewport.height-rect.bottom-gap-padding),above=Math.max(0,rect.top-gap-padding);
  const upward=below<naturalHeight&&above>below;
  const available=upward?above:below,height=Math.min(naturalHeight,Math.max(1,available));
  return {width,left:Math.max(padding,Math.min(rect.left,viewport.width-width-padding)),top:Math.max(padding,Math.min(upward?rect.top-gap-height:rect.bottom+gap,viewport.height-padding-height)),maxHeight:height};
}

export function optionScrollTop(listRect,optionRect,current){
  if(optionRect.top<listRect.top)return Math.max(0,current+optionRect.top-listRect.top);
  if(optionRect.bottom>listRect.bottom)return current+optionRect.bottom-listRect.bottom;
  return current;
}
