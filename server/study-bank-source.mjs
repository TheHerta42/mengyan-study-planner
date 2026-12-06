import {lookup} from 'node:dns/promises';
import {get} from 'node:https';
import {BlockList, isIP} from 'node:net';
import {Transform, Writable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createBrotliDecompress,createGunzip,createInflate} from 'node:zlib';
import {ServiceError} from './repository.mjs';

const maxBytes = 768 * 1024;
const maxDecodedBytes = 2 * 1024 * 1024;
const maxCharacters = 20_000;
const timeoutMs = 10_000;
const metadataOnly = ['zhihu.com','zhimg.com','bilibili.com','bilibili.tv','b23.tv','bili2233.cn',
  'biliapi.net','biliapi.com','bilivideo.com','bilivideo.cn','hdslb.com','acgvideo.com'];
const refused = message => new ServiceError(message,'STUDY_LINK_UNAVAILABLE',422);
const badAddress = () => refused('请使用公开的 HTTPS 网页地址，或直接粘贴自己的笔记。');

function subdomain(host, domain) {
  return host === domain || host.endsWith('.'+domain);
}

function biliPage(url) {
  const host=url.hostname.toLowerCase().replace(/\.$/,'');
  if (['b23.tv','bili2233.cn'].includes(host)) return 'redirect';
  if (!['www.bilibili.com','m.bilibili.com','bilibili.com'].includes(host)) return '';
  if (/^\/video\/(?:BV[\da-z]{10}|av\d+)\/?$/i.test(url.pathname)) return 'bili-description';
  if (/^\/(?:read\/cv\d+|opus\/\d+)\/?$/.test(url.pathname)) return 'bili-article';
  return '';
}

const nonPublic = new BlockList();
for (const [address,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],
  ['168.63.129.16',32],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],
  ['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) {
  nonPublic.addSubnet(address,bits,'ipv4');
}
for (const [address,bits] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) {
  nonPublic.addSubnet(address,bits,'ipv6');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::',3,'ipv6');

function publicIP(address) {
  const family = isIP(address);
  return family === 4 ? !nonPublic.check(address,'ipv4')
    : family === 6 && !address.includes('%') && globalV6.check(address,'ipv6') && !nonPublic.check(address,'ipv6');
}

export function validateStudyLink(raw, {referenceOnly=false}={}) {
  if (typeof raw !== 'string' || raw.length>4096) throw badAddress();
  let url;
  try {url=new URL(raw.trim());} catch {throw badAddress();}
  const host=url.hostname.toLowerCase().replace(/\.$/,'').replace(/^\[|\]$/g,'');
  if (url.protocol!=='https:' || url.username || url.password ||
      (isIP(host) ? !publicIP(host) : !host.includes('.') ||
       ['localhost','local','localdomain','internal','home.arpa','invalid','test'].some(name=>subdomain(host,name)))) {
    throw badAddress();
  }
  if (!referenceOnly && metadataOnly.some(domain=>subdomain(host,domain)) && !biliPage(url)) {
    throw refused('此来源可保留链接。请补充自己的学习笔记，北枳会根据你提供的文字整理。');
  }
  url.hash='';
  return url.href;
}

function beforeAbort(operation, signal) {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{once:true});
    operation.then(resolve,reject).finally(()=>signal.removeEventListener('abort',onAbort));
  });
}

async function resolveAddress(url, resolver, signal) {
  const name=url.hostname.replace(/^\[|\]$/g,'');
  const results=isIP(name) ? [{address:name,family:isIP(name)}]
    : await beforeAbort(resolver(name,{all:true,verbatim:true}), signal);
  if (!results.length) throw refused('当前网络无法解析这个域名。请换网络或粘贴自己的笔记。');
  if (results.some(({address,family})=>!publicIP(address) || isIP(address)!==family)) {
    throw refused('当前网络将此域名解析到保留地址。请换网络，或粘贴自己的摘记。');
  }
  return results[0];
}

function openDocument(url, address, signal) {
  // Connect only to an address already checked for this hop; keep the original hostname for TLS.
  const lookupPinned=(_host,options,done)=>options.all ? done(null,[address]) : done(null,address.address,address.family);
  return new Promise((resolve,reject)=>{
    const request=get(url,{agent:false,lookup:lookupPinned,signal,
      headers:{Accept:'text/html, text/plain;q=0.9','Accept-Encoding':'gzip, br, deflate','User-Agent':'Mengyan-Study/1.0'}},resolve);
    request.on('error',reject);
  });
}

const entityNames={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ensp:' ',emsp:' ',middot:'·',times:'×',divide:'÷',
  minus:'−',plusmn:'±',le:'≤',ge:'≥',ne:'≠',pi:'π',radic:'√',deg:'°',ldquo:'“',rdquo:'”',lsquo:'‘',rsquo:'’'};
function decodeEntities(value) {
  return value.replace(/&(#[xX][\da-fA-F]{1,6}|#\d{1,7}|[A-Za-z]{2,7});/g,(match,name)=>{
    if (name[0]!=='#') return Object.hasOwn(entityNames,name)?entityNames[name]:match;
    const n=/^#x/i.test(name)?parseInt(name.slice(2),16):Number(name.slice(1));
    return n>0 && n<=0x10ffff && !(n>=0xd800 && n<=0xdfff)?String.fromCodePoint(n):' ';
  });
}

const skipped = new Set(['head','script','style','noscript','svg','template','nav','footer','form','iframe','canvas']);
const lines = new Set(['p','br','div','section','li','article','h1','h2','h3','h4','h5','h6','tr','hr','pre']);
function* htmlTokens(html, hidden) {
  const lower=html.toLowerCase();
  let index=0;
  while (index<html.length) {
    const tag=html.indexOf('<',index);
    if (tag<0) {yield {text:html.slice(index)};break;}
    if (tag>index) yield {text:html.slice(index,tag)};
    if (html.startsWith('<!--',tag)) {
      const end=html.indexOf('-->',tag+4);
      index=end<0?html.length:end+3;
      continue;
    }
    if (!/[a-z/!?]/i.test(html[tag+1]||' ')) {yield {text:'<'};index=tag+1;continue;}
    let quote='',end=tag+1;
    for (;end<html.length;end++) {
      const c=html[end];
      if (quote) {if(c===quote)quote='';}
      else if (c==='"'||c==="'")quote=c;
      else if (c==='>')break;
    }
    const name=/^<\/?([a-zA-Z][\w:-]*)/.exec(html.slice(tag,Math.min(end+1,tag+80)))?.[1]?.toLowerCase();
    index=end+1;
    if (!name) continue;
    const closing=html[tag+1]==='/';
    if (!closing && hidden.has(name)) {
      const close=lower.indexOf('</'+name,index);
      const closingEnd=close<0 ? -1 : html.indexOf('>',close);
      index=closingEnd<0?html.length:closingEnd+1;
      yield {text:' '};
    } else yield {name,closing,start:tag,end:index};
  }
}

function htmlText(html) {
  const segments=[];
  for (const token of htmlTokens(html,skipped)) {
    if (token.text!==undefined) segments.push(token.text);
    else if (lines.has(token.name)) segments.push('\n');
  }
  return decodeEntities(segments.join('')).replace(/[\t\f\v ]+/g,' ').replace(/ *\n[\s]*\n */g,'\n').trim();
}

function tagAttributes(tag) {
  const attrs=Object.create(null);
  for (const match of tag.matchAll(/([^\s=<>/"']+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s<>]+))/g)) {
    attrs[match[1].toLowerCase()]=decodeEntities(match[2]??match[3]??match[4]);
  }
  return attrs;
}

const hiddenOnBili=new Set([...skipped].filter(tag=>tag!=='head'));
function publicBiliText(html,kind) {
  let target=null, best='', describedAsArticle=false;
  const descriptions=[];
  for (const token of htmlTokens(html,hiddenOnBili)) {
    if (!token.name) continue;
    if (target) {
      if (token.name===target.tag) target.depth+=token.closing?-1:1;
      if (!target.depth) {
        const body=htmlText(html.slice(target.start,token.start));
        if (body.length>best.length) best=body;
        target=null;
      }
      continue;
    }
    if (token.closing) continue;
    if (token.name==='meta') {
      const attrs=tagAttributes(html.slice(token.start,token.end));
      const key=(attrs.property||attrs.itemprop||attrs.name||'').toLowerCase();
      if (key==='og:type' && attrs.content?.toLowerCase()==='article') describedAsArticle=true;
      if ((key==='description'||key==='og:description') && attrs.content) descriptions.push(attrs.content);
    } else if (kind==='bili-article' && ['div','section','article'].includes(token.name)) {
      const attrs=tagAttributes(html.slice(token.start,token.end));
      const markers=[attrs.id||'',...(attrs.class||'').split(/\s+/)];
      const articleBody=markers.some(name=>['read-article-holder','article-holder','read-article-content','article-content'].includes(name));
      if (token.name==='article' || articleBody || (describedAsArticle && markers.includes('opus-module-content'))) {
        target={tag:token.name,depth:1,start:token.end};
      }
    }
  }
  if (kind==='bili-description') {
    for (const value of descriptions) {
      const text=htmlText(value).split(/[,，\n]\s*(?:视频播放量|弹幕量|点赞数|投硬币枚数|视频作者)\s*\d*/)[0].trim();
      if (text.length>=12 && !/^(?:哔哩哔哩|bilibili|视频播放量|弹幕量|点赞数|投硬币枚数|视频作者)[，,\s（(：:]|(?:国内知名的?视频弹幕网站|来哔哩哔哩|上哔哩哔哩|登录后查看)|^(?:暂无简介|简介补充中|未经作者授权)/i.test(text)) return text;
    }
    throw refused('视频页面没有可读取的公开简介。请在链接下补充自己的观看笔记。');
  }
  if (best.length<24 || /(?:登录|开通会员|购买|付费)后(?:方可|可)?(?:查看|阅读)(?:完整|全文|正文)/.test(best)) {
    throw refused('没有取得可阅读的 B 站公开文章正文。请在链接下补充自己的学习笔记。');
  }
  return best;
}

function decodeBody(bytes, type) {
  const charset=/charset\s*=\s*["']?([\w-]+)/i.exec(type)?.[1] ||
    /<meta\b[^>]{0,280}charset\s*=\s*["']?([\w-]+)/i.exec(bytes.subarray(0,4096).toString('latin1'))?.[1] || 'utf-8';
  try {return new TextDecoder(charset).decode(bytes);} catch {throw refused('网页编码暂不支持。请粘贴自己的学习笔记。');}
}

async function readBody(response,signal) {
  const tooLarge=()=>refused('网页过大。请粘贴这次想整理的内容。');
  if (Number(response.headers['content-length'])>maxBytes) throw tooLarge();
  const encoding=String(response.headers['content-encoding']||'identity').trim().toLowerCase();
  const decoders={gzip:createGunzip,'x-gzip':createGunzip,br:createBrotliDecompress,deflate:createInflate};
  if (encoding!=='identity' && !Object.hasOwn(decoders,encoding)) throw refused('暂时无法读取这个网页的压缩格式。请粘贴自己的学习笔记。');
  let transferred=0,expanded=0;
  const chunks=[];
  const limitWire=new Transform({transform(chunk,_encoding,done){
    transferred+=chunk.length;
    if (transferred>maxBytes) return done(tooLarge());
    done(null,chunk);
  }});
  const collect=new Writable({write(chunk,_encoding,done){
    expanded+=chunk.length;
    if (expanded>maxDecodedBytes) return done(tooLarge());
    chunks.push(chunk);
    done();
  }});
  const streams=[response,limitWire];
  if (encoding!=='identity') streams.push(decoders[encoding]());
  await pipeline(...streams,collect,{signal});
  return Buffer.concat(chunks,expanded);
}

export async function readStudyLink(raw, {signal}={}, {resolve=lookup,open=openDocument}={}) {
  const deadline=AbortSignal.timeout(timeoutMs);
  const guard=signal?AbortSignal.any([signal,deadline]):deadline;
  let current=raw;
  try {
    for(let hop=0;hop<=4;hop++) {
      const url=new URL(validateStudyLink(current));
      const address=await resolveAddress(url,resolve,guard);
      guard.throwIfAborted();
      const res=await open(url,address,guard);
      try {
        if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
          current=new URL(res.headers.location,url).href;
          continue;
        }
        if (res.statusCode!==200) throw refused('这个网页暂时无法直接读取。你可以保留链接，并粘贴自己的学习笔记。');
        const biliKind=biliPage(url);
        if (biliKind==='redirect') throw refused('短链接没有指向可阅读的网页。请粘贴原页面链接或自己的笔记。');
        const type=String(res.headers['content-type']||'');
        const media=type.split(';')[0].trim().toLowerCase();
        if (!['text/plain','text/html','application/xhtml+xml'].includes(media)) throw refused('此链接没有可读取的网页文字。请粘贴自己的学习笔记。');
        const rawText=decodeBody(await readBody(res,guard),type);
        const plain=media==='text/plain';
        const title=plain ? '' : htmlText(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(rawText)?.[1]||'').slice(0,200);
        const content=(biliKind ? publicBiliText(rawText,biliKind) : plain ? rawText : htmlText(rawText)).trim();
        if(content.length<12)throw refused('页面中可读取的文字太少。请补充自己的学习笔记。');
        return {url:url.href,title:title||url.hostname,text:content.slice(0,maxCharacters),
          kind:biliKind || (plain?'text':'webpage'),truncated:content.length>maxCharacters};
      } finally {res.destroy();}
    }
    throw refused('网页跳转次数过多。请粘贴最终页面链接，或提供自己的学习笔记。');
  } catch(error) {
    if(error instanceof ServiceError)throw error;
    if(signal?.aborted)throw error;
    throw new ServiceError(deadline.aborted?'读取网页超时，可重试或粘贴自己的学习笔记。':'暂时无法读取网页，可重试或粘贴自己的学习笔记。','STUDY_LINK_NETWORK',502);
  }
}
