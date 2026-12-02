#import <AppKit/AppKit.h>
#import <objc/runtime.h>

// Tao owns the application delegate, but doesn't implement AppKit's pre-quit
// hook. Keep its delegate and let Inkstone finish the user's pending edits.
static bool (*requestQuit)(void);
static BOOL awaitingReply;

static NSApplicationTerminateReply shouldTerminate(id delegate, SEL action, NSApplication *app) {
  if (!awaitingReply) {
    if (!requestQuit()) return NSTerminateNow;
    awaitingReply = YES;
  }
  return NSTerminateLater;
}

bool inkstone_install_quit_handler(bool (*callback)(void)) {
  id<NSApplicationDelegate> delegate = NSApp.delegate;
  SEL action = @selector(applicationShouldTerminate:);
  struct objc_method_description method =
      protocol_getMethodDescription(@protocol(NSApplicationDelegate), action, NO, YES);
  if (!delegate || !method.types ||
      !class_addMethod([delegate class], action, (IMP)shouldTerminate, method.types)) {
    return false;
  }
  requestQuit = callback;
  // AppKit caches optional delegate selectors when the delegate is assigned.
  NSApp.delegate = nil;
  NSApp.delegate = delegate;
  return true;
}

bool inkstone_reply_to_quit(bool allow) {
  if (!awaitingReply) return false;
  awaitingReply = NO;
  [NSApp replyToApplicationShouldTerminate:allow];
  return true;
}
