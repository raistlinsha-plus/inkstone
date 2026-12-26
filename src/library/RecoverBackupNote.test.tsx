// @vitest-environment jsdom
import { afterEach,expect,test,vi } from "vitest";
import { cleanup,render,screen,fireEvent } from "@testing-library/react";
import RecoverBackupNote from "./RecoverBackupNote";
const invoke=vi.hoisted(()=>vi.fn());
vi.mock("@tauri-apps/api/core",()=>({invoke}));
afterEach(()=>{cleanup();invoke.mockReset()});
test("switching to another writable space keeps the validated snapshot and selected backup note",async()=>{
  const open=vi.fn(), saved={id:"copy",title:"恢复.md",projectId:"b"};
  invoke.mockImplementation(async(_,params)=>({title:"原件",content:params.projectId+" 内容",assets:0,saved:params.operation?saved:null}));
  render(<RecoverBackupNote path="backup" manifestHash="v1" target={{projectId:"a",name:"甲",refresh:vi.fn(),open}}
    projects={[{id:"a",title:"甲"},{id:"b",title:"乙"},{id:"c",title:"归档",archived:true}]}
    notes={[{id:"note",title:"原件",space:"空间",trashed:true}]} busy={false} prepare={async()=>true} onBusy={vi.fn()}/>);
  expect(screen.queryByRole("option",{name:"归档"})).toBeNull();
  fireEvent.change(screen.getByLabelText("选择备份文档"),{target:{value:"note"}});
  await screen.findByText("a 内容");
  fireEvent.change(screen.getByLabelText("恢复到空间"),{target:{value:"b"}});
  await screen.findByText("b 内容");
  fireEvent.click(screen.getByRole("button",{name:"另存为新文档"}));
  fireEvent.click(await screen.findByRole("button",{name:"打开副本"}));
  expect(open).toHaveBeenCalledWith(saved);
  expect(invoke).toHaveBeenLastCalledWith("library_backup_note",expect.objectContaining({documentId:"note",projectId:"b",manifestHash:"v1"}));
});
