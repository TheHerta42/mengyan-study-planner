// A lone pasted URL requests a note. A URL inside a regular question remains part of that question.
export function chatLinkNote(value) {
  const text=value.trim();
  const urls=[...text.matchAll(/https?:\/\/[^\s\u3000，。！？；、「」『』（）【】<>]+/gi)];
  if(urls.length!==1)return null;
  const url=urls[0][0];
  const before=text.slice(0,urls[0].index).trim();
  const after=text.slice(urls[0].index+url.length).trim();
  const own=/^(?:我的笔记|我自己的笔记|我的学习笔记|笔记原文)\s*[：:]\s*([\s\S]+)$/.exec(after);
  const instructions=[before,own?'':after].join(' ').trim();
  if(instructions && !/(?:整理|总结|归纳|生成|做|记).{0,10}笔记|(?:读|学习|总结|归纳|看看|学一下).{0,8}(?:网页|页面|链接|文章|资料)|帮我学习一下|(?:请|帮我)总结一下/.test(instructions))return null;
  return {url,...(own?{text:own[1].trim()}:{})};
}
