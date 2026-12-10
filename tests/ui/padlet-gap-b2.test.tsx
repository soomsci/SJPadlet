// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FILTERED_POST_MESSAGE, type BoardView } from '@contracts';
import { BoardWorkspace, Dashboard } from '@features/boards';
import { Presentation } from '@features/boards/presentation';
import { boardFixture } from './board-fixture';

vi.mock('@features/live',()=>({watchBoard:()=>()=>undefined}));
afterEach(()=>{cleanup();vi.unstubAllGlobals();vi.restoreAllMocks();});
function mockBoard(view:BoardView) {
  vi.stubGlobal('fetch',vi.fn(async(path:string,init?:RequestInit)=>{
    if(path.endsWith('/drafts')) return Response.json({data:[]});
    if(path==='/api/upload-policy')return Response.json({data:{images_only:true,max_bytes:1048576}});
    if(path.endsWith('/reaction') && init?.method==='PUT')return Response.json({data:view});
    return Response.json({data:view});
  }));
}
function modeView(mode:BoardView['board']['reaction_mode'],manage=true):BoardView {
  return {...boardFixture,can_manage:manage,board:{...boardFixture.board,reaction_mode:mode},posts:boardFixture.posts.slice(0,1).map(post=>({...post,can_edit:manage,reactions:{mode,count:2,mine:mode==='star'?4:null,up:1,down:1,average:4.5},...(mode==='grade'?{grade:92}:{})}))};
}
it('renders a single horizontal timeline in section-rank then post-rank order',async()=>{
  const view={...boardFixture,board:{...boardFixture.board,format:'timeline' as const},posts:[boardFixture.posts[2],{...boardFixture.posts[1],section_id:'section-1',rank:200},boardFixture.posts[0]]};
  mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  const region=await screen.findByRole('region',{name:'타임라인'});
  const cards=region.querySelectorAll('article');expect([...cards].map(card=>card.id)).toEqual(['post-post-0','post-post-1','post-post-2']);
  expect(region.querySelectorAll('.board-timeline-dot')).toHaveLength(3);
  expect(region.querySelector('.board-timeline-section')?.textContent).toBe('1조');
  expect(screen.getByRole('button',{name:'섹션'})).toBeTruthy();
});
it('renders accessible table columns, truncates body, opens details by Enter and retains actions',async()=>{
  const view={...boardFixture,board:{...boardFixture.board,format:'table' as const},posts:[{...boardFixture.posts[0],body:'가'.repeat(81)}]};
  mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  const table=await screen.findByRole('table');expect(within(table).getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual(['제목','내용(앞 80자)','섹션','작성자','시각','반응','댓글 수','게시물 작업']);
  expect(within(table).getByText('가'.repeat(80))).toBeTruthy();expect(within(table).queryByText('가'.repeat(81))).toBeNull();
  const row=within(table).getByRole('row',{name:`${view.posts[0].title} 열기`});row.focus();fireEvent.keyDown(row,{key:'Enter'});
  const dialog=screen.getByRole('dialog',{name:view.posts[0].title});expect(within(dialog).getByText('가'.repeat(81))).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button',{name:'닫기'}));expect(document.activeElement).toBe(row);
  const menu=within(table).getByLabelText(`${view.posts[0].title} 게시물 작업`);fireEvent.click(menu);expect(screen.queryByRole('dialog')).toBeNull();
  menu.closest('details')!.open=true;fireEvent.click(within(table).getByRole('button',{name:'게시물 수정'}));expect(screen.getByRole('dialog',{name:'생각 수정하기'})).toBeTruthy();
});
it('opens table details by row click without triggering a mutation',async()=>{
  const view={...boardFixture,board:{...boardFixture.board,format:'table' as const}};mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  const table=await screen.findByRole('table');fireEvent.click(within(table).getByText(view.posts[1].body));expect(screen.getByRole('dialog',{name:view.posts[1].title})).toBeTruthy();
  expect(vi.mocked(fetch).mock.calls.every(([,init])=>!init?.method)).toBe(true);
});
it('sends a versioned down-vote with an idempotency key',async()=>{
  const view=modeView('vote');mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  fireEvent.click(await screen.findByRole('button',{name:'반대'}));
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/reaction',expect.objectContaining({method:'PUT',body:JSON.stringify({version:1,value:-1}),headers:expect.objectContaining({'Idempotency-Key':expect.any(String)})})));
  expect(screen.getByText('찬성 1')).toBeTruthy();expect(screen.getByText('반대 1')).toBeTruthy();
});
it('renders star summary and supports selecting and clearing stars',async()=>{
  const view=modeView('star');mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  expect(await screen.findByText('별점 4.5 · 2명')).toBeTruthy();
  expect(screen.getByRole('button',{name:'별점 4점'}).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button',{name:'별점 5점'}));
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/reaction',expect.objectContaining({body:JSON.stringify({version:1,value:5})})));
  await waitFor(()=>expect(screen.getByRole('button',{name:'별점 삭제'}).hasAttribute('disabled')).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'별점 삭제'}));await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/reaction',expect.objectContaining({body:JSON.stringify({version:1})})));
});
it('allows only managers to input grades, supports saving and deletion, and displays the author score',async()=>{
  const view=modeView('grade');mockBoard(view);const {unmount}=render(<BoardWorkspace boardId={view.board.id}/>);
  const input=await screen.findByRole('spinbutton',{name:'점수 (0–100)'});fireEvent.change(input,{target:{value:'87'}});fireEvent.submit(input.closest('form')!);
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/grade',expect.objectContaining({method:'PUT',body:JSON.stringify({version:1,value:87})})));
  await waitFor(()=>expect(screen.getByRole('button',{name:'삭제'}).hasAttribute('disabled')).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'삭제'}));await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/posts/post-0/grade',expect.objectContaining({method:'DELETE',body:JSON.stringify({version:1})})));
  unmount();const student=modeView('grade',false);student.posts[0].is_mine=true;mockBoard(student);render(<BoardWorkspace boardId={view.board.id}/>);
  expect(await screen.findByText('점수 92')).toBeTruthy();expect(screen.queryByRole('spinbutton')).toBeNull();
});
it('does not render someone else’s score or confidential details in presentation',async()=>{
  const view=modeView('grade',false);mockBoard(view);const {unmount}=render(<BoardWorkspace boardId={view.board.id}/>);
  await screen.findByText(view.posts[0].title);expect(screen.queryByText('점수 92')).toBeNull();expect(screen.queryByRole('spinbutton')).toBeNull();unmount();
  render(<Presentation view={{...view,can_manage:true,posts:[{...view.posts[0],filter_reason:'word_filter'}]}} onClose={()=>undefined}/>);
  expect(screen.queryByText(/92|표현 필터|word_filter/)).toBeNull();
});
it('template picker sends the selected id and keeps an explicit board title',async()=>{
  vi.stubGlobal('fetch',vi.fn(async(path:string,init?:RequestInit)=>init?.method==='POST'?Response.json({error:{message:'합성 중단'}},{status:400}):Response.json({data:{boards:[],next_cursor:null}})));
  render(<Dashboard/>);fireEvent.click(await screen.findByRole('button',{name:'만들기'}));
  const dialog=screen.getByRole('dialog',{name:'새로운 수업 공간 만들기'});
  const title=within(dialog).getByRole('textbox',{name:'게시판 이름'});fireEvent.change(title,{target:{value:'우리 반 토론'}});
  const template=within(dialog).getByRole('button',{name:'토론 찬성 · 반대 · 질문'});template.focus();fireEvent.click(template);
  expect(template.getAttribute('aria-pressed')).toBe('true');expect(document.activeElement).toBe(template);
  expect((title as HTMLInputElement).value).toBe('우리 반 토론');fireEvent.submit(title.closest('form')!);
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/boards',expect.objectContaining({method:'POST',body:expect.any(String)})));
  const create=vi.mocked(fetch).mock.calls.find(([,init])=>init?.method==='POST')!;expect(JSON.parse(String(create[1]?.body))).toMatchObject({template:'debate',title:'우리 반 토론',format:'columns'});
  expect(within(dialog).getByRole('button',{name:/타임라인/})).toBeTruthy();expect(within(dialog).getByRole('button',{name:/^표/})).toBeTruthy();
});
it('saves reaction mode and word-filter settings',async()=>{
  const view=modeView('like');mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  fireEvent.click(await screen.findByRole('button',{name:'게시판 설정'}));const dialog=screen.getByRole('dialog',{name:'수업 공간 설정'});
  fireEvent.change(within(dialog).getByRole('combobox',{name:/반응 방식/}),{target:{value:'star'}});
  fireEvent.click(within(dialog).getByRole('switch',{name:/부적절한 표현 거르기/}));fireEvent.click(within(dialog).getByRole('button',{name:'설정 저장'}));
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/boards/preview-board',expect.objectContaining({method:'PATCH',body:expect.any(String)})));
  const save=vi.mocked(fetch).mock.calls.find(([,init])=>init?.method==='PATCH')!;expect(JSON.parse(String(save[1]?.body))).toMatchObject({reaction_mode:'star',word_filter:false,version:1});
});
it.each(['create','edit'])('announces the filtered-post message after %s',async(kind)=>{
  const view={...boardFixture,can_manage:false,posts:boardFixture.posts.slice(0,1).map(post=>({...post,is_mine:true}))};
  vi.stubGlobal('fetch',vi.fn(async(path:string,init?:RequestInit)=>{
    if(path.endsWith('/drafts'))return Response.json({data:[]});if(path==='/api/upload-policy')return Response.json({data:{images_only:true,max_bytes:1048576}});
    if(init?.method==='POST' && path.endsWith('/posts'))return Response.json({data:{view,post_id:'new-post',filtered:true}});
    if(init?.method==='PATCH')return Response.json({data:{...view,filtered:true}});
    return Response.json({data:view});
  }));
  render(<BoardWorkspace boardId={view.board.id}/>);await screen.findByText(view.posts[0].title);
  if(kind==='create')fireEvent.click(screen.getAllByRole('button',{name:'게시물 추가'})[0]);
  else {const menu=screen.getByLabelText(`${view.posts[0].title} 게시물 작업`);menu.closest('details')!.open=true;fireEvent.click(screen.getByRole('button',{name:'게시물 수정'}));}
  const dialog=screen.getByRole('dialog',{name:kind==='create'?'새로운 생각 남기기':'생각 수정하기'});
  const title=within(dialog).getByRole('textbox',{name:/제목/});fireEvent.change(title,{target:{value:'합성 필터 내용'}});
  await waitFor(()=>expect(within(dialog).getByRole('button',{name:kind==='create'?'생각 올리기':'수정 저장'}).hasAttribute('disabled')).toBe(false));
  fireEvent.submit(title.closest('form')!);expect(await screen.findByText(FILTERED_POST_MESSAGE)).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('shows the expression-filter badge only to managers',async()=>{
  const view={...boardFixture,posts:[{...boardFixture.posts[0],status:'pending' as const,filter_reason:'word_filter'}]};mockBoard(view);const {unmount}=render(<BoardWorkspace boardId={view.board.id}/>);
  expect(await screen.findByText('표현 필터')).toBeTruthy();unmount();mockBoard({...view,can_manage:false});render(<BoardWorkspace boardId={view.board.id}/>);await screen.findByText(view.posts[0].title);expect(screen.queryByText('표현 필터')).toBeNull();
});

it('closes table detail before opening the edit composer',async()=>{
  const view={...boardFixture,board:{...boardFixture.board,format:'table' as const},posts:boardFixture.posts.slice(0,1)};
  mockBoard(view);render(<BoardWorkspace boardId={view.board.id}/>);
  const table=await screen.findByRole('table');fireEvent.click(within(table).getByRole('button',{name:view.posts[0].title}));
  const dialog=screen.getByRole('dialog');within(dialog).getByLabelText(`${view.posts[0].title} 게시물 작업`).closest('details')!.open=true;
  fireEvent.click(within(dialog).getByRole('button',{name:'게시물 수정'}));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);expect(screen.getByRole('dialog',{name:'생각 수정하기'})).toBeTruthy();
});
