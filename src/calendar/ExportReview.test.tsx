// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {it,vi,expect,afterEach} from "vitest";
import ExportReview from "./ExportReview";
import {exportCalendar} from "./export";
vi.mock("./export",()=>({exportCalendar:vi.fn().mockResolvedValue(undefined)}));
afterEach(cleanup);
it("counts markers separately, excludes personal rows by default and exports the reviewed selection",async()=>{
  const id=crypto.randomUUID();
  const event={id,title:"private",start:"2026-12-31",end:"2027-01-03",allDay:true,timeZone:"UTC",notes:"",status:"planned" as const};
  const rows=[{event:{...event,id:crypto.randomUUID(),title:"meeting"},key:"source",id:event.id,source:"memo"},...["due","plan"].map(kind=>({key:"task:"+id+":"+kind,id,event,source:"personal",personal:true}))];
  render(<ExportReview rows={rows} scope="months" zone="UTC" onClose={vi.fn()}/>);
  expect(screen.getByRole("status").textContent).toContain("任务标记 0");
  expect(screen.getByRole("status").textContent).toContain("2027-01-02");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByRole("status").textContent).toContain("任务标记 2");
  fireEvent.click(screen.getByText("确认导出 ICS"));
  await waitFor(()=>expect(exportCalendar).toHaveBeenCalledOnce());
  expect(vi.mocked(exportCalendar).mock.calls[0][0].match(/BEGIN:VEVENT/g)).toHaveLength(3);
});
