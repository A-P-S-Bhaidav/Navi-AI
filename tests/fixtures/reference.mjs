// Executable illustration of one part of the flow, after extraction and explicit confirmation.
// Inputs are known fictional facts. This has no ASR, no official authority and no applicant storage.
export const blank = () => ({ months:null, type:null, coverage:'unknown', covered:null, pending:null, revision:0, previous:[], refused:false });
export function project(s) {
  let action;
  if (s.pending) action='CONFIRM';
  else if (s.months===null) action='ASK_DURATION';
  else if (s.months<60) action='REFER_SHORT';
  else if (s.months===60) action='REFER_BOUNDARY';
  else if (s.coverage==='none') action='REFER_NONE';
  else if (s.coverage==='unknown') action=s.type?'ASK_COVERAGE':'ASK_EVIDENCE';
  else if (s.coverage==='uncertain') action='REFER_TYPE';
  else if (s.coverage==='partial') action='REFER_PARTIAL';
  else if (s.coverage==='full_recent' && ['rent','electricity','water'].includes(s.type)) action='CHECK_LIST';
  else action='REFER_TYPE';
  return {action,maySuggestWitnesses:action==='REFER_NONE', exportBlocked:!!s.pending || action.startsWith('ASK_')};
}
const facts=s=>({months:s.months,type:s.type,coverage:s.coverage,covered:s.covered});
const integer=n=>Number.isSafeInteger(n)&&n>=0;
function amend(s,e){
  if('duration' in e && !integer(e.duration) && e.duration!==null) throw Error('duration');
  if('proof' in e) {
    const [type,coverage,covered=null]=e.proof;
    if(![null,'electricity','water','rent','other'].includes(type) || !['unknown','none','partial','full_recent','uncertain'].includes(coverage)) throw Error('evidence');
    if(covered!==null && !integer(covered)) throw Error('months');
    if(coverage==='none' && (type || covered!==null)) throw Error('none with proof');
    if(coverage==='full_recent' && (covered===null || covered<60)) throw Error('period');
    if(coverage==='partial' && covered!==null && (covered===0||covered>=60)) throw Error('partial');
    return {...facts(s),months:'duration' in e?e.duration:s.months,type,coverage,covered};
  }
  return {...facts(s),months:'duration' in e?e.duration:s.months};
}
export function advance(s,e) {
  if(e.reset) return blank();
  if('expectedRevision' in e && e.expectedRevision!==s.revision) return s;
  const next={...s,revision:s.revision+1,refused:false};
  if(e.refuse) return {...next,refused:true};
  if(e.propose) return {...next,pending:amend(s,e.propose)};
  if(e.cancel) return {...next,pending:null};
  if(e.undo) return s.previous.length?{...next,...s.previous.at(-1),pending:null,previous:s.previous.slice(0,-1)}:s;
  if(e.confirm && !s.pending) return s;
  if(!e.confirm && !('duration' in e || 'proof' in e)) throw Error('unrecognized test event');
  return {...next,...(e.confirm?s.pending:amend(s,e)),pending:null,previous:[...s.previous,facts(s)]};
}
