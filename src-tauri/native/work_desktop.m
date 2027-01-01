// A single AX value assignment to an explicitly selected, empty TextEdit document.
// No key/mouse synthesis, window activation, pasteboard, screen capture or scripts.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>

typedef void (*InkStop)(uint64_t);
typedef bool (*InkCurrent)(uint64_t);

// Registration belongs to the main run loop. AX requests run on a blocking worker
// so an unresponsive target cannot prevent delivery of the stop shortcut.
static EventHotKeyRef emergency;
static EventHandlerRef handler;
// Share this chord with work sessions. All modifications are on the main queue.
extern void inkstone_work_emergency_stop(void);
static unsigned workGuards;
static id workSleep, workSession, workScreen, workLock;
static uint64_t active;
static InkStop onStop;
static id resigned, keyLost, sleeping, sessionChanged, screensOff;
static const EventHotKeyID shortcut = { 0x496e6b53, 492 }; // InkS

bool ink_desktop_trusted(bool prompt) {
    if (!prompt) return AXIsProcessTrusted();
    NSDictionary *options = @{ (__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES };
    return AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options);
}

static void releaseShortcut(uint64_t epoch) {
    if (active != epoch || !epoch) return;
    active = 0;
    if (emergency && !workGuards) { UnregisterEventHotKey(emergency); emergency = NULL; }
    if (resigned) [NSNotificationCenter.defaultCenter removeObserver:resigned];
    if (keyLost) [NSNotificationCenter.defaultCenter removeObserver:keyLost];
    NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
    if (sleeping) [center removeObserver:sleeping];
    if (sessionChanged) [center removeObserver:sessionChanged];
    if (screensOff) [center removeObserver:screensOff];
    resigned = keyLost = sleeping = sessionChanged = screensOff = nil;
    onStop = NULL;
}

void ink_desktop_disarm(uint64_t epoch) {
    // Called from any thread. Never unregister a newer reservation.
    dispatch_async(dispatch_get_main_queue(), ^{ releaseShortcut(epoch); });
}

static OSStatus shortcutPressed(EventHandlerCallRef caller, EventRef event, void *unused) {
    EventHotKeyID key = {0};
    if (GetEventParameter(event, kEventParamDirectObject, typeEventHotKeyID, NULL,
                          sizeof key, NULL, &key) != noErr ||
        key.signature != shortcut.signature || key.id != shortcut.id) return eventNotHandledErr;
    if (active && onStop) onStop(active);
    if (workGuards) inkstone_work_emergency_stop();
    return noErr;
}

static bool registerEmergency(void) {
    if (emergency) return true;
    EventTypeSpec event = {kEventClassKeyboard, kEventHotKeyPressed};
    if (!handler && InstallApplicationEventHandler(shortcutPressed, 1, &event, NULL,
                                                    &handler) != noErr) return false;
    return RegisterEventHotKey(kVK_ANSI_Period, controlKey | optionKey | cmdKey,
                               shortcut, GetApplicationEventTarget(), kEventHotKeyExclusive,
                               &emergency) == noErr;
}

bool ink_computer_guard(void) {
    __block bool ok = false;
    void (^acquire)(void) = ^{
        if (!registerEmergency()) return;
        ok = true;
        if (workGuards++ != 0) return;
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        NSOperationQueue *main = NSOperationQueue.mainQueue;
        void (^interrupt)(NSNotification *) = ^(NSNotification *note) {
            if (workGuards) inkstone_work_emergency_stop();
        };
        workSleep = [center addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:main usingBlock:interrupt];
        workSession = [center addObserverForName:NSWorkspaceSessionDidResignActiveNotification object:nil queue:main usingBlock:interrupt];
        workScreen = [center addObserverForName:NSWorkspaceScreensDidSleepNotification object:nil queue:main usingBlock:interrupt];
        workLock = [NSDistributedNotificationCenter.defaultCenter addObserverForName:@"com.apple.screenIsLocked"
                      object:nil queue:main usingBlock:interrupt];
    };
    if (NSThread.isMainThread) acquire(); else dispatch_sync(dispatch_get_main_queue(), acquire);
    return ok;
}

void ink_computer_unguard(void) {
    dispatch_async(dispatch_get_main_queue(), ^{
        if (!workGuards || --workGuards) return;
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        [center removeObserver:workSleep];
        [center removeObserver:workSession];
        [center removeObserver:workScreen];
        [NSDistributedNotificationCenter.defaultCenter removeObserver:workLock];
        workSleep = workSession = workScreen = workLock = nil;
        if (emergency && !active) { UnregisterEventHotKey(emergency); emergency = NULL; }
    });
}

static BOOL foreground(void) {
    if (!NSApp.active || !NSApp.keyWindow || NSApp.modalWindow) return NO;
    NSDictionary *session = CFBridgingRelease(CGSessionCopyCurrentDictionary());
    return [session[(__bridge NSString *)kCGSessionOnConsoleKey] boolValue] &&
           ![session[@"CGSSessionScreenIsLocked"] boolValue];
}

// Called only by the worker that requested a window list.
bool ink_desktop_arm(uint64_t epoch, InkStop stop, InkCurrent current) {
    __block bool armed = false;
    dispatch_sync(dispatch_get_main_queue(), ^{
        if (!current(epoch) || !foreground()) return;
        if (active) releaseShortcut(active);
        if (!registerEmergency()) return;
        active = epoch;
        onStop = stop;
        void (^cancel)(NSNotification *) = ^(NSNotification *n) {
            if (active == epoch && onStop) onStop(epoch);
        };
        NSOperationQueue *main = NSOperationQueue.mainQueue;
        resigned = [NSNotificationCenter.defaultCenter addObserverForName:NSApplicationDidResignActiveNotification
                    object:NSApp queue:main usingBlock:cancel];
        keyLost = [NSNotificationCenter.defaultCenter addObserverForName:NSWindowDidResignKeyNotification
                    object:NSApp.keyWindow queue:main usingBlock:cancel];
        NSNotificationCenter *center = NSWorkspace.sharedWorkspace.notificationCenter;
        sleeping = [center addObserverForName:NSWorkspaceWillSleepNotification object:nil queue:main usingBlock:cancel];
        sessionChanged = [center addObserverForName:NSWorkspaceSessionDidResignActiveNotification object:nil queue:main usingBlock:cancel];
        screensOff = [center addObserverForName:NSWorkspaceScreensDidSleepNotification object:nil queue:main usingBlock:cancel];
        armed = true;
    });
    return armed;
}

static id attr(id element, CFStringRef name) {
    if (!element) return nil;
    CFTypeRef result = NULL;
    if (AXUIElementCopyAttributeValue((__bridge AXUIElementRef)element, name, &result) != kAXErrorSuccess)
        return nil;
    return CFBridgingRelease(result);
}

static BOOL validElement(id element, pid_t pid) {
    if (!element || CFGetTypeID((__bridge CFTypeRef)element) != AXUIElementGetTypeID()) return NO;
    AXUIElementRef ax = (__bridge AXUIElementRef)element;
    pid_t owner = 0;
    return AXUIElementGetPid(ax, &owner) == kAXErrorSuccess && owner == pid &&
           AXUIElementSetMessagingTimeout(ax, 0.65f) == kAXErrorSuccess;
}

static BOOL sameElement(id left, id right) {
    return left && right && CFEqual((__bridge CFTypeRef)left, (__bridge CFTypeRef)right);
}

static BOOL textEdit(NSRunningApplication *app) {
    // A bundle ID alone is not an identity. Only the system application is allowed.
    return app && !app.terminated && !app.hidden && app.finishedLaunching &&
           [app.bundleIdentifier isEqualToString:@"com.apple.TextEdit"] &&
           [app.executableURL.path isEqualToString:@"/System/Applications/TextEdit.app/Contents/MacOS/TextEdit"];
}

static NSString *untitledDocument(id window) {
    if (![attr(window, kAXRoleAttribute) isEqual:(__bridge id)kAXWindowRole] ||
        ![attr(window, kAXSubroleAttribute) isEqual:(__bridge id)kAXStandardWindowSubrole] ||
        ![attr(window, kAXMinimizedAttribute) isEqual:@NO] ||
        ![attr(window, kAXModalAttribute) isEqual:@NO] ||
        [attr(window, kAXEditedAttribute) boolValue]) return nil;

    CFTypeRef document = NULL;
    AXError result = AXUIElementCopyAttributeValue((__bridge AXUIElementRef)window, kAXDocumentAttribute, &document);
    if (document) { CFRelease(document); return nil; }
    if (result != kAXErrorNoValue && result != kAXErrorAttributeUnsupported) return nil;
    NSString *title = attr(window, kAXTitleAttribute);
    if (![title isKindOfClass:NSString.class] || !title.length || title.length > 128) return nil;
    // Also check the title. A missing file URL alone does not mean a window
    // represents a new document. Fail closed for unknown localizations.
    if ([title rangeOfString:@"^(Untitled|未命名|无标题|無標題|無題|名称未設定|제목 없음|Sans titre|Sin título|Ohne Titel)( [0-9]+)?$"
                     options:NSRegularExpressionSearch].location == NSNotFound) return nil;
    return title;
}

// Traverse only document containers, never general-purpose controls, sheets or
// toolbars. Inspect character count first to avoid fetching existing documents.
static id emptyEditor(id window, pid_t pid) {
    NSMutableArray *nodes = [NSMutableArray arrayWithObject:window];
    id editor = nil;
    for (NSUInteger i = 0; i < nodes.count; ++i) {
        NSArray *children = attr(nodes[i], kAXChildrenAttribute);
        if (![children isKindOfClass:NSArray.class] || children.count > 64) return nil;
        for (id child in children) {
            if (!validElement(child, pid)) return nil;
            id role = attr(child, kAXRoleAttribute);
            if (!role || [role isEqual:(__bridge id)kAXSheetRole]) return nil;
            if ([role isEqual:(__bridge id)kAXScrollAreaRole] ||
                [role isEqual:(__bridge id)kAXSplitGroupRole] ||
                [role isEqual:(__bridge id)kAXGroupRole]) {
                if (nodes.count >= 24) return nil;
                [nodes addObject:child];
            } else if ([role isEqual:(__bridge id)kAXTextAreaRole]) {
                if (editor || [attr(child, kAXSubroleAttribute) isEqual:(__bridge id)kAXSecureTextFieldSubrole] ||
                    ![attr(child, kAXEnabledAttribute) isEqual:@YES] ||
                    ![attr(child, kAXNumberOfCharactersAttribute) isEqual:@0] ||
                    !sameElement(attr(child, kAXWindowAttribute), window)) return nil;
                Boolean writable = false;
                if (AXUIElementIsAttributeSettable((__bridge AXUIElementRef)child, kAXValueAttribute,
                                                  &writable) != kAXErrorSuccess || !writable) return nil;
                editor = child;
            }
        }
    }
    return editor;
}

@interface InkDesktopWindow : NSObject
@property(nonatomic,strong) NSRunningApplication *owner;
@property(nonatomic,strong) id window;
@property(nonatomic,strong) id editor;
@property(nonatomic,copy) NSString *title;
@end
@implementation InkDesktopWindow
@end

static NSArray *windows(pid_t pid) {
    id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
    if (!validElement(app, pid)) return nil;
    NSArray *list = attr(app, kAXWindowsAttribute);
    return [list isKindOfClass:NSArray.class] ? list : nil;
}

// Returned object is owned by the Rust reservation. Only eligible titles cross
// IPC. In particular the actual process, window and control stay in the host.
const void *ink_desktop_scan(uint64_t epoch, InkCurrent current) {
    @autoreleasepool {
        @try {
            if (!current(epoch) || !AXIsProcessTrusted()) return NULL;
            NSMutableArray<InkDesktopWindow *> *choices = [NSMutableArray array];
            NSMutableSet<NSString *> *seen = [NSMutableSet set], *duplicates = [NSMutableSet set];
            for (NSRunningApplication *app in [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.apple.TextEdit"]) {
                if (!textEdit(app)) continue;
                pid_t pid = app.processIdentifier;
                NSArray *list = windows(pid);
                if (!list) return NULL;
                for (id window in list) {
                    if (!current(epoch)) return NULL;
                    if (!validElement(window, pid)) continue;
                    NSString *title = untitledDocument(window);
                    if (!title) continue;
                    if ([seen containsObject:title]) { [duplicates addObject:title]; continue; }
                    [seen addObject:title];
                    id editor = emptyEditor(window, pid);
                    if (!editor) continue;
                    InkDesktopWindow *target = [InkDesktopWindow new];
                    target.owner = app;
                    target.window = window;
                    target.editor = editor;
                    target.title = title;
                    [choices addObject:target];
                }
            }
            NSMutableArray *filtered = [NSMutableArray array];
            for (InkDesktopWindow *choice in choices)
                if (![duplicates containsObject:choice.title]) [filtered addObject:choice];
            return CFBridgingRetain([filtered copy]);
        } @catch (NSException *e) {
            return NULL;
        }
    }
}
void ink_desktop_release(const void *snapshot) {
    @autoreleasepool { CFRelease(snapshot); }
}
size_t ink_desktop_count(const void *snapshot) {
    return [(__bridge NSArray *)snapshot count];
}
const char *ink_desktop_title(const void *snapshot, size_t index) {
    NSArray<InkDesktopWindow *> *list = (__bridge NSArray *)snapshot;
    if (index >= list.count) return NULL;
    return list[index].title.UTF8String;
}

static uint64_t inputCount(void) {
    return (uint64_t)CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventKeyDown) +
        CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventLeftMouseDown) +
        CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventRightMouseDown) +
        CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventOtherMouseDown);
}

// 1 = read back exactly. 0 = never attempted. -1 = attempted, do not retry.
int ink_desktop_write(const void *snapshot, size_t index, uint64_t epoch, InkCurrent current,
                      const char *utf8) {
    @autoreleasepool {
        BOOL submitted = NO;
        @try {
            uint64_t input = inputCount();
            NSString *text = [NSString stringWithUTF8String:utf8];
            NSArray<InkDesktopWindow *> *list = (__bridge NSArray *)snapshot;
            if (!text.length || index >= list.count || !current(epoch) || !AXIsProcessTrusted()) return 0;
            InkDesktopWindow *target = list[index];
            NSRunningApplication *app = target.owner;
            if (!textEdit(app)) return 0;
            pid_t pid = app.processIdentifier;
            NSArray *all = windows(pid);
            BOOL found = NO;
            for (id window in all) if (sameElement(window, target.window)) { found = YES; break; }
            if (!found || !validElement(target.window, pid) ||
                ![target.title isEqualToString:untitledDocument(target.window)] ||
                !sameElement(target.editor, emptyEditor(target.window, pid))) return 0;
            __block BOOL allowed = NO;
            dispatch_sync(dispatch_get_main_queue(), ^{
                allowed = active == epoch && emergency && foreground();
            });
            if (!allowed || !textEdit(app) || !AXIsProcessTrusted() ||
                ![attr(target.editor, kAXValueAttribute) isEqual:@""] ||
                input != inputCount() || !current(epoch)) return 0;

            AXUIElementRef editor = (__bridge AXUIElementRef)target.editor;
            submitted = YES;
            // Timeouts can mean the action was delivered. Read back even on error.
            AXUIElementSetAttributeValue(editor, kAXValueAttribute, (__bridge CFStringRef)text);
            if (!current(epoch) || !AXIsProcessTrusted() || !textEdit(app) ||
                !sameElement(attr(target.editor, kAXWindowAttribute), target.window) ||
                ![attr(target.editor, kAXNumberOfCharactersAttribute) isEqual:@(text.length)]) return -1;
            return [attr(target.editor, kAXValueAttribute) isEqual:text] ? 1 : -1;
        } @catch (NSException *e) {
            return submitted ? -1 : 0;
        }
    }
}
