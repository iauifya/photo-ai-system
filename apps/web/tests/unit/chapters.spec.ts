import { describe, expect, it } from 'vitest'
import { chapterRevision, validateChapters } from '../../server/ai/chapters'

const chapters=['a','b','c','d'].map(id=>({id,name:id,description:'',revision:1}))
const ctx={photoId:'p',albumId:'album',chapterRevision:chapterRevision(chapters),tags:[],chapters}
const candidate=(chapterId:string,rank:number)=>({chapterId,rank,reason:'符合章節描述',confidence:0.8})
const validate=(recommendations:unknown[])=>validateChapters({...ctx,schemaVersion:'1',recommendations},ctx)
describe('chapter recommendation contract',()=>{
  it('accepts zero or fewer than three matching chapters',()=>{
    expect(validate([])).toEqual([])
    expect(validate([candidate('d',1)])).toHaveLength(1)
  })
  it('rejects invented chapters, duplicates, gaps, excess results and invalid scores',()=>{
    for(const rows of [[candidate('x',1)],[candidate('a',1),candidate('a',2)],[candidate('c',2)],
      chapters.map((c,i)=>candidate(c.id,i+1)),[{...candidate('a',1),confidence:1.1}]]) expect(()=>validate(rows)).toThrow()
  })
  it('invalidates output after chapter edits, reorder or a change of photo',()=>{
    expect(chapterRevision([...chapters].reverse())).not.toBe(ctx.chapterRevision)
    expect(chapterRevision([{...chapters[0]!,revision:2},...chapters.slice(1)])).not.toBe(ctx.chapterRevision)
    expect(()=>validateChapters({...ctx,schemaVersion:'1',photoId:'other',recommendations:[]},ctx)).toThrow()
  })
})
