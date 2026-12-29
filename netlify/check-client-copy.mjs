// Reusable public copy check. Pass it rendered HTML, plain text or page sources.
// Do not scan private staff instructions or fixtures containing negative examples.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const rules = [
  ["fee verification", /\b(?:double[- ]?check|confirm|check|verify|reconfirm)\b[^.!?\n]{0,65}\b(?:fees?|charges?|prices?|pricing|costs?|tuition|amounts?|rates?)\b[^.!?\n]{0,30}\b(?:with|by|through|at|from) (?:the |our |your )?(?:school|office|staff|team|reception|company|business|clinic|administration|provider|admissions)\b/i],
  ["fee referral", /\b(?:contact|ask|call|check with|reach out to)\b[^.!?\n]{0,40}\b(?:school|office|staff|team|reception|company|business|clinic|admissions)\b[^.!?\n]{0,30}\b(?:verify|confirm|double[- ]?check|check)\b[^.!?\n]{0,30}\b(?:fees?|prices?|pricing|tuition|charges?|rates?)\b/i],
  ["internal note", /\b(?:draft copy|internal (?:instructions?|notes?)|editorial (?:notes?|review)|pending (?:client|school|staff) (?:approval|confirmation)|needs? (?:client|school|staff) confirmation|awaiting client approval|do not promise|answer approved school questions|identify royalty|as an ai (?:language )?model)\b/i],
  ["placeholder", /\b(?:lorem ipsum|replace this text|your (?:business|school|company) name here|insert (?:company|school|business) name here)\b|\[(?:insert|add|replace|client name|company name|school name|fee here)[^\]]{0,55}\]/i],
];
export function copyFindings(source){
  const plain = source.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi," ")
    .replace(/<!--[\s\S]*?-->/g," ").replace(/<\/?(?:strong|span|i|b|a|em|br)\b[^>]*>/gi," ")
    .replace(/&(?:nbsp|#160|#xA0);/gi," ").replace(/\s+/g," ");
  return rules.filter(([,rule])=>rule.test(plain)).map(([type])=>type);
}
export function checkFiles(paths){
  const issues=[];
  for(const path of paths){
    for(const issue of copyFindings(readFileSync(path,"utf8"))) issues.push(path+" — "+issue);
  }
  if(issues.length)throw Error("Review public wording before publishing\n"+issues.join("\n"));
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const files=process.argv.slice(2);
  if(!files.length)throw Error("Provide public page, HTML or text files.");
  checkFiles(files);
  console.log("Public wording checks passed for "+files.length+" files. Review the rendered pages before publishing.");
}
