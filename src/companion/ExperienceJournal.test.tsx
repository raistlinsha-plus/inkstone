// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import ExperienceJournal from "./ExperienceJournal";
import type { Snapshot } from "./types";
afterEach(cleanup);
test("failed experience save keeps editable text and a retry succeeds", async () => {
  const snapshot = {
    timezone: "Asia/Shanghai",
    cards: [
      {
        id: "card",
        spaceId: "s",
        characterId: "motuan",
        text: "旧文字",
        day: "2026-11-05",
        kind: "complete",
      },
    ],
    pending: [],
  } as unknown as Snapshot;
  const save = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  render(
    <ExperienceJournal
      snapshot={snapshot}
      spaceId="s"
      busy={false}
      onCard={save}
      onRetry={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "编辑" }));
  fireEvent.change(screen.getByRole("textbox", { name: "修改经历卡" }), {
    target: { value: "重要的新文字" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await screen.findByRole("alert");
  expect(
    (screen.getByRole("textbox", { name: "修改经历卡" }) as HTMLTextAreaElement)
      .value,
  ).toBe("重要的新文字");
  fireEvent.click(screen.getByRole("button", { name: "保存修改" }));
  await waitFor(() =>
    expect(screen.queryByRole("textbox", { name: "修改经历卡" })).toBeNull(),
  );
  expect(save.mock.calls).toEqual([
    ["card", "重要的新文字"],
    ["card", "重要的新文字"],
  ]);
});

test("editing a second card keeps the first draft and pending text never crosses spaces",async()=>{
  const cards=["one","two"].map(id=>({id,spaceId:"A",characterId:"motuan",text:id,kind:"milestone",day:"2026-12-01"}));
  const snapshot={generation:"gen",cards,timezone:"UTC",pending:[{token:"tok",eventId:"pending",text:"other-private",receipt:{spaceId:"B"}}]} as unknown as Snapshot;
  const onCard=vi.fn().mockResolvedValue(true),drafts=new Map<string,string>();
  const mount=()=>render(<ExperienceJournal snapshot={snapshot} spaceId="A" drafts={drafts} busy={false} onRetry={vi.fn()} onCard={onCard}/>);
  const ui=mount();
  expect(screen.queryByText(/other-private/)).toBeNull();
  expect(screen.queryByText("删除待存内容")).toBeNull();
  expect(screen.getAllByText(/里程碑/)).toHaveLength(2);
  fireEvent.click(screen.getAllByText("编辑")[0]);
  fireEvent.change(screen.getByLabelText("修改经历卡"),{target:{value:"私密草稿"}});
  fireEvent.click(screen.getByText("编辑"));
  ui.unmount();
  mount();
  fireEvent.click(screen.getAllByText("编辑")[0]);
  expect(screen.getByLabelText<HTMLTextAreaElement>("修改经历卡").value).toBe("私密草稿");
  fireEvent.click(screen.getByText("取消"));
  fireEvent.click(screen.getAllByText("删除卡片文字")[0]);
  expect(onCard).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("确认删除"));
  await waitFor(()=>expect(onCard).toHaveBeenCalledWith("one",null));
});
