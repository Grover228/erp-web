import {test} from "node:test";
import assert from "node:assert/strict";
import {nextArchiveOffsets,archiveCompleteness,validArchiveReport} from "../src/pages/edoArchiveView.mjs";
test("only unfinished direction paginates",()=>{assert.deepEqual(nextArchiveOffsets({results:{incoming:{complete:true,nextOffset:null},outgoing:{complete:false,nextOffset:500}}}),{outgoing:500});assert.equal(nextArchiveOffsets({results:{incoming:{complete:true,nextOffset:null}}}),null)});
test("partial isn't whole history and invalid results are not accepted",()=>{assert.match(archiveCompleteness({complete:false}),/часть/);assert.match(archiveCompleteness({complete:true,wholeHistory:false}),/Последняя/);assert.equal(validArchiveReport({total:0}),false);assert.equal(validArchiveReport({readOnly:true,complete:false,wholeHistory:false,total:0,groups:[],documents:[],results:{}}),true)});
