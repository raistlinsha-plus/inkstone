// Standalone fixture. Compile with clang -fobjc-arc -framework AppKit.
// No library is opened and no global events are posted.
#import "../motuan.m"
#include <assert.h>
int main(void) {
    @autoreleasepool {
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
        [NSApp finishLaunching];
        NSWindow *key = NSApp.keyWindow;
        assert(!inkstone_motuan(0, 0, false, false));
        assert(!inkstone_motuan(3, 1, true, false));
        assert(inkstone_motuan(1, 1, true, false) == 1);
        InkstoneMotuanPanel *tile = nil;
        for (NSWindow *window in NSApp.windows) {
            if ([window isKindOfClass:InkstoneMotuanPanel.class]) tile = (InkstoneMotuanPanel *)window;
        }
        assert(tile && !tile.canBecomeMainWindow && !tile.canBecomeKeyWindow);
        assert(tile.styleMask & NSWindowStyleMaskNonactivatingPanel);
        assert(NSApp.keyWindow == key);
        InkstoneMotuanView *view = (InkstoneMotuanView *)tile.contentView;
        assert(view.sill && view.ornament == 1);
        for (int n = 0; n <= 3; n++) {
            assert(inkstone_motuan(3, n, false, true));
            [tile display];
            assert(view.ornament == n && !view.sill);
        }
        NSEvent *(^tap)(int, int) = ^NSEvent *(int x, int y) {
            return [NSEvent mouseEventWithType:NSEventTypeLeftMouseUp location:NSMakePoint(x, y)
                modifierFlags:0 timestamp:0 windowNumber:tile.windowNumber context:nil
                eventNumber:1 clickCount:1 pressure:0];
        };
        [view mouseUp:tap(42, 44)];
        assert(view.happy && NSApp.keyWindow == key);
        assert(inkstone_motuan(3, 8+2, false, true));
        [tile display];
        assert(view.dragon && view.ornament == 2 && !view.happy);
        [view mouseUp:tap(42, 44)];
        assert(view.happy && NSApp.keyWindow == key);
        [tile display];
        assert(inkstone_motuan(3, 2, false, true));
        assert(!view.dragon && !view.happy);
        NSRect outside = NSMakeRect(-50000, 90000, 88, 72);
        outside.origin = keepOnScreen(outside, tile.screen, YES);
        assert(NSContainsRect(tile.screen.visibleFrame, outside));
        [view mouseUp:tap(75, 58)];
        assert(!inkstone_motuan(0, 0, false, false));
        assert(!inkstone_motuan(3, 3, false, false));
        assert(inkstone_motuan(1, 2, false, false) == 1);
        assert(!inkstone_motuan(2, 0, false, false));
        assert(inkstone_motuan(1, 4, false, false) == -1);
        puts("PASS · nonactivating panel, click, screens, ornaments, close, hidden refresh");
    }
}
