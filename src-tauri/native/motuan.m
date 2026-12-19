#import <AppKit/AppKit.h>
#include "aji.h"

// A compact, entirely clickable tile. No WebView, key handling, global event
// monitors or idle timers. Only user input and display changes redraw the tile.
@interface InkstoneMotuanPanel : NSPanel
@end

@interface InkstoneMotuanView : NSView
@property(nonatomic) unsigned char ornament;
@property(nonatomic) BOOL sill;
@property(nonatomic) BOOL dragon;
@property(nonatomic) BOOL perched;
@property(nonatomic) BOOL happy;
@property(nonatomic) BOOL letter;
@property(nonatomic) BOOL dragged;
@property(nonatomic) NSPoint start;
@property(nonatomic) NSPoint origin;
@end

static NSPoint keepOnScreen(NSRect tile, NSScreen *screen, BOOL snap) {
    NSRect work = NSInsetRect(screen.visibleFrame, 8, 8);
    NSPoint p = tile.origin;
    CGFloat right = NSMaxX(work) - NSWidth(tile), top = NSMaxY(work) - NSHeight(tile);
    CGFloat margin = snap ? 20 : 0;
    if (p.x < NSMinX(work) + margin) p.x = NSMinX(work);
    if (p.x > right - margin) p.x = right;
    if (p.y < NSMinY(work) + margin) p.y = NSMinY(work);
    if (p.y > top - margin) p.y = top;
    return p;
}

@implementation InkstoneMotuanPanel
- (BOOL)canBecomeKeyWindow { return NO; }
- (BOOL)canBecomeMainWindow { return NO; }
- (void)adjustForDisplays:(NSNotification *)change {
    NSScreen *screen = self.screen ?: NSScreen.mainScreen;
    if (screen && self.visible)
        [self setFrameOrigin:keepOnScreen(self.frame, screen, NO)];
}
@end

static void block(unsigned rgb, CGFloat x, CGFloat y, CGFloat width, CGFloat height) {
    [[NSColor colorWithSRGBRed:((rgb >> 16) & 255) / 255.0
                         green:((rgb >> 8) & 255) / 255.0
                          blue:(rgb & 255) / 255.0 alpha:1] setFill];
    NSRectFill(NSMakeRect(x, y, width, height));
}

@implementation InkstoneMotuanView
- (BOOL)isFlipped { return YES; }
- (BOOL)acceptsFirstMouse:(NSEvent *)event { return YES; }
- (BOOL)acceptsFirstResponder { return NO; }
- (void)mouseDown:(NSEvent *)event {
    self.start = NSEvent.mouseLocation;
    self.origin = self.window.frame.origin;
    self.dragged = NO;
}
- (void)mouseDragged:(NSEvent *)event {
    NSPoint pt = NSEvent.mouseLocation;
    CGFloat dx = pt.x - self.start.x, dy = pt.y - self.start.y;
    if (!self.dragged && (dx * dx + dy * dy < 9)) return;
    if (self.dragon && !self.dragged) self.needsDisplay = YES;
    self.dragged = YES;
    [self.window setFrameOrigin:NSMakePoint(self.origin.x + dx, self.origin.y + dy)];
}
- (void)mouseUp:(NSEvent *)event {
    if (self.dragged) {
        NSScreen *screen = self.window.screen ?: NSScreen.mainScreen;
        if (screen) {
            NSPoint p = keepOnScreen(self.window.frame, screen, YES);
            [self.window setFrameOrigin:p];
            self.perched = p.x == NSMinX(screen.visibleFrame) + 8 ||
                p.x + NSWidth(self.bounds) == NSMaxX(screen.visibleFrame) - 8;
        }
        self.dragged = NO;
        if (self.dragon) self.needsDisplay = YES;
        return;
    }
    NSPoint p = [self convertPoint:event.locationInWindow fromView:nil];
    if (p.x >= NSWidth(self.bounds) - 22 && p.y <= 22) {
        [self.window orderOut:nil];
        return;
    }
    if (self.letter) {
        self.letter = NO;
        self.needsDisplay = YES;
        for (NSWindow *main in NSApp.windows) {
            if (!main.canBecomeMainWindow || main.isExcludedFromWindowsMenu) continue;
            if (main.miniaturized) [main deminiaturize:nil];
            [main makeKeyAndOrderFront:nil];
            [NSApp activateIgnoringOtherApps:YES];
            break;
        }
        return;
    }
    self.happy = !self.happy;
    self.needsDisplay = YES;
}
- (void)drawRect:(NSRect)dirty {
    NSBezierPath *bg = [NSBezierPath bezierPathWithRoundedRect:NSInsetRect(self.bounds, .5, .5)
                                                       xRadius:14 yRadius:14];
    [[NSColor colorWithSRGBRed:.92 green:.94 blue:.88 alpha:.99] setFill];
    [bg fill];
    [[NSColor colorWithSRGBRed:.28 green:.38 blue:.33 alpha:.32] setStroke];
    [bg stroke];
    [NSBezierPath strokeLineFromPoint:NSMakePoint(71, 9) toPoint:NSMakePoint(79, 17)];
    [NSBezierPath strokeLineFromPoint:NSMakePoint(71, 17) toPoint:NSMakePoint(79, 9)];

    // Motuan's two poses share the pixel grid of the main companion sprite.
    unsigned ink = 0x303d35, moss = 0x536354, gold = 0xf2d895;
    block(0xc6d3bc, 11, 61, 64, 3);
    if (self.dragon) {
        for (int y = 0; y < 15; ++y) {
            for (int x = 0; x < 18; ) {
                char ch = aji_rows[y][x];
                int first = x++;
                while (x < 18 && aji_rows[y][x] == ch) x++;
                if (ch < '0' || ch > '7') continue;
                int up = self.dragged ? (14 - y) / 4 : 0;
                block(aji_colors[ch-'0'], 8+first*4, 4+y*4-up, 4*(x-first), 4+((self.dragged && y%4 == 3)?1:0));
            }
        }
        if (self.perched && !self.dragged) {
            block(aji_colors[0], 72, 36, 12, 5); block(aji_colors[0], 80, 39, 4, 8);
            block(aji_colors[3], 72, 37, 10, 2);
        }
        if (self.happy) {
            for(NSInteger x = 24; x<=48; x+=24) {
                block(aji_colors[2], x, 28, 8, 8);
                block(aji_colors[0], x-2, 30, 12, 4);
            }
            block(aji_colors[3], 13, 12, 4, 8); block(aji_colors[3], 11, 16, 8, 4);
            block(aji_colors[5], 13, 16, 2, 2);
        }
    } else {
    block(ink, 60, 54, 12, 5); block(ink, 70, 45, 5, 12); block(ink, 73, 43, 4, 6);
    block(ink, 30, 42, 33, 18); block(ink, 26, 55, 40, 6);
    block(moss, 35, 47, 23, 10); block(gold, 28, 58, 6, 3); block(gold, 57, 58, 6, 3);
    NSInteger up = self.happy ? -3 : 0;
    block(ink, 23, 15+up, 7, 16); block(ink, 57, 14+up, 7, 16);
    block(ink, 29, 19+up, 5, 9); block(ink, 52, 18+up, 5, 8);
    block(ink, 23, 22+up, 41, 22); block(ink, 20, 28+up, 47, 11);
    block(ink, 29, 42+up, 29, 5); block(moss, 25, 20+up, 3, 6);
    block(moss, 59, 19+up, 3, 6); block(0xeadac4, 41, 38+up, 5, 2);
    for (NSInteger x = 31; x < 60; x += 20) {
        if (self.happy) {
            block(gold, x-1, 31+up, 8, 3); block(0xcc9b81, x-2, 36+up, 6, 3);
        } else block(gold, x, 31, 5, 5);
    }
    }
    if (self.letter) {
        block(ink, 5, 40, 28, 20);
        block(0xfff2c7, 7, 42, 24, 16);
        for (NSInteger j=0; j<6; j++) {
            block(0xb4864d, 7+2*j, 42+j, 2, 2);
            block(0xb4864d, 29-2*j, 42+j, 2, 2);
        }
        block(0xc96b51, 17, 47, 4, 4);
        return;
    }
    NSInteger y = self.sill ? 12 : 49;
    switch (self.ornament) {
        case 1: // folded fish
            block(0xcd8058, 7, y, 4, 12); block(0xcf7153, 11, y+3, 14, 6);
            block(0xe79a67, 14, y+1, 8, 10); block(ink, 20, y+3, 2, 2); break;
        case 2: // lamp
            block(0x997348, 10, y-1, 11, 7); block(0xf2bb58, 8, y+2, 15, 5);
            block(0x7e6c54, 14, y+7, 3, 5); block(0x7e6c54, 10, y+11, 11, 2); break;
        case 3: // leaf
            block(0x6a8855, 9, y+4, 10, 7); block(0x87a86c, 14, y+1, 8, 7);
            block(moss, 7, y+10, 4, 3); break;
        default:
            block(0xa19578, 10, y+2, 10, 10); block(0xfff9e9, 11, y+2, 8, 8);
            block(0xdcceaf, 13, y+4, 4, 2); break;
    }
}
@end

// Action values match PanelAction in motuan_desktop.rs. Refresh never opens
// a closed tile, even if a settings change arrived after the user dismissed it.
int32_t inkstone_motuan(uint8_t action, uint8_t item, bool sill, bool english) {
    static InkstoneMotuanPanel *panel;
    bool dragon = (item & 8) != 0;
    item &= ~8;
    if (!NSThread.isMainThread || action > 5 || item > 3) return -1;
    if (action == 0) return panel.visible;
    if (action == 4 || action == 5) {
        if (!panel.visible) return 0;
        InkstoneMotuanView *tile = (InkstoneMotuanView *)panel.contentView;
        tile.letter = action == 4;
        tile.needsDisplay = YES;
        return 1;
    }
    if (action == 2) { [panel orderOut:nil]; return 0; }
    if (action == 3 && !panel.visible) return 0;
    NSScreen *screen = panel.screen ?: NSScreen.mainScreen;
    if (!screen) return -1;
    if (!panel) {
        NSRect visible = screen.visibleFrame;
        NSRect tile = NSMakeRect(NSMaxX(visible)-102, NSMidY(visible)-36, 88, 72);
        panel = [[InkstoneMotuanPanel alloc] initWithContentRect:tile
            styleMask:NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel
            backing:NSBackingStoreBuffered defer:NO];
        panel.opaque = NO;
        panel.backgroundColor = NSColor.clearColor;
        panel.hasShadow = YES;
        panel.floatingPanel = YES;
        panel.level = NSFloatingWindowLevel;
        panel.hidesOnDeactivate = NO;
        panel.becomesKeyOnlyIfNeeded = YES;
        panel.releasedWhenClosed = NO;
        panel.restorable = NO;
        panel.excludedFromWindowsMenu = YES;
        panel.collectionBehavior = NSWindowCollectionBehaviorMoveToActiveSpace |
            NSWindowCollectionBehaviorFullScreenNone | NSWindowCollectionBehaviorIgnoresCycle;
        panel.contentView = [[InkstoneMotuanView alloc] initWithFrame:NSMakeRect(0,0,88,72)];
        [NSNotificationCenter.defaultCenter addObserver:panel selector:@selector(adjustForDisplays:)
            name:NSApplicationDidChangeScreenParametersNotification object:nil];
    }
    InkstoneMotuanView *view = (InkstoneMotuanView *)panel.contentView;
    if (action == 1) view.letter = NO;
    if (view.dragon != dragon) view.happy = NO;
    view.dragon = dragon;
    view.ornament = item;
    view.sill = sill;
    view.toolTip = dragon ? (english ? @"Pet Aji · Drag to move · × to hide" : @"点一点阿霁 · 拖动贴边 · × 收起") :
        english ? @"Pet Motuan · Drag to move · × to hide" : @"点一点墨团 · 拖动贴边 · × 收起";
    view.needsDisplay = YES;
    if (action == 1) {
        [panel setFrameOrigin:keepOnScreen(panel.frame, screen, NO)];
        [panel orderFrontRegardless];
    }
    return panel.visible;
}
