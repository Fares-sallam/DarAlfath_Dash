import { describe, it, expect } from 'vitest';
import { mergePhoneRows, phoneLayoutCacheKey } from './homeBlocks';
const row = (section_key: string, sort_order: number, extra = {}) => ({ section_key, kind: section_key, sort_order, visible: true, ...extra });
describe('phone mirror composition', () => {
  it('keeps old app rows untouched when disabled', () => {
    const app = [row('ebook-library',0)];
    expect(mergePhoneRows([row('offers',0)],app,false)).toEqual(app);
    expect(mergePhoneRows([],app,true)).toEqual(app);
  });
  it('web order, tile de-duplication, and all-books last', () => {
    expect(mergePhoneRows([row('offers',0),row('tile',1,{kind:'library-tile'}),row('features',2)],
      [row('ebook-library',0),row('all-books',1)],true).map(r=>r.section_key)).toEqual(['offers','tile','features','all-books']);
  });
  it('desktop and non-Egypt blocks cannot become visible', () => {
    expect(mergePhoneRows([row('offers',0,{devices:'desktop'}),row('features',1,{countries:['SA']}),row('departments',2,{devices:'mobile',countries:['EG']})],[],true).map(r=>r.visible)).toEqual([false,false,true]);
    expect(phoneLayoutCacheKey('web')).not.toBe(phoneLayoutCacheKey('app'));
  });
});
