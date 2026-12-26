// @vitest-environment jsdom
import {render,screen,fireEvent,cleanup} from "@testing-library/react";
import {it,expect,vi,afterEach} from "vitest";
import StartupState from "./StartupState";
afterEach(cleanup);
it.each([["permission denied","账户"],["No such file","目录"],["read timed out","读取未完成"]])("shows a recovery route for %s",(error,hint)=>{
  const open=vi.fn(),retry=vi.fn();
  render(<StartupState error={error} target="My folder" onRetry={retry} onLibrary={open}/>);
  expect(screen.getByRole("alert").textContent).toContain(hint);
  expect(screen.getByText("My folder")).toBeTruthy();
  fireEvent.click(screen.getByText("返回本机资料库"));
  expect(open).toHaveBeenCalledOnce();
  expect(retry).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("重新打开资料"));
  expect(retry).toHaveBeenCalledOnce();
});
