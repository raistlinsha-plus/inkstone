// Only called by the approved Rust work runner on a blocking worker.
// AX and WKWebView handles stay here. The model sees short-lived random IDs.
#import <AppKit/AppKit.h>
#import <ApplicationServices/ApplicationServices.h>
#import <Carbon/Carbon.h>
#import <WebKit/WebKit.h>
#import <sys/wait.h>
#import <errno.h>

// Observe the shell's exit without reaping it. The Rust runner can then
// signal the dedicated process group without ever using a recycled PID.
int ink_terminal_exited(pid_t child) {
    siginfo_t info = {0};
    if (waitid(P_PID, (id_t)child, &info, WNOHANG | WEXITED | WNOWAIT) < 0)
        return errno == EINTR ? 0 : -1;
    return info.si_pid == child;
}

typedef struct {
    const void *context;
    bool (*active)(const void *);
} InkCheck;

static NSString *const stale = @"ERR:目标或权限有变化，请重新观察后再操作。";
static NSString *const unknown = @"ERR:结果待核对，已尝试操作但无法证实结果。请先检查目标，勿重复执行。";
static NSString *const noAccess = @"ERR:需要在系统设置的「隐私与安全性 → 辅助功能」允许 Inkstone，返回后请重新观察窗口。";
static NSString *const stopped = @"ERR:工作已停止、超时或屏幕已锁定。";

bool ink_computer_locked(void) {
    @autoreleasepool {
        NSDictionary *session = CFBridgingRelease(CGSessionCopyCurrentDictionary());
        return ![session[(__bridge NSString *)kCGSessionOnConsoleKey] boolValue] ||
               [session[@"CGSSessionScreenIsLocked"] boolValue];
    }
}
bool ink_computer_accessible(void) { return AXIsProcessTrusted(); }
bool ink_computer_screen(void) { return CGPreflightScreenCaptureAccess(); }
static BOOL current(InkCheck check) {
    return check.active(check.context) && !ink_computer_locked();
}
static NSString *clean(id value, NSUInteger max) {
    if (![value isKindOfClass:NSString.class]) return @"";
    NSString *s = value;
    if (s.length > max) s = [s substringToIndex:NSMaxRange([s rangeOfComposedCharacterSequenceAtIndex:max - 1])];
    return [s stringByReplacingOccurrencesOfString:@"[\\p{Cc}\\p{Cf}]" withString:@" "
                                            options:NSRegularExpressionSearch range:NSMakeRange(0, s.length)];
}
static NSString *json(id data) {
    NSData *bytes = [NSJSONSerialization dataWithJSONObject:data options:0 error:nil];
    return bytes ? [[NSString alloc] initWithData:bytes encoding:NSUTF8StringEncoding] : stale;
}
static uint64_t inputCount(void) {
    return (uint64_t)CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventKeyDown) +
        CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventLeftMouseDown) +
        CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventRightMouseDown) +
        CGEventSourceCounterForEventType(kCGEventSourceStateHIDSystemState, kCGEventOtherMouseDown);
}
static double now(void) { return NSProcessInfo.processInfo.systemUptime; }
static NSString *newID(void) { return NSUUID.UUID.UUIDString; }
static id attr(id element, CFStringRef key) {
    CFTypeRef v = NULL;
    if (!element || AXUIElementCopyAttributeValue((__bridge AXUIElementRef)element,key,&v) != kAXErrorSuccess) return nil;
    return CFBridgingRelease(v);
}
static BOOL owned(id e, pid_t pid) {
    if (!e || CFGetTypeID((__bridge CFTypeRef)e) != AXUIElementGetTypeID()) return NO;
    AXUIElementRef ax = (__bridge AXUIElementRef)e;
    pid_t actual = 0;
    return AXUIElementGetPid(ax,&actual) == kAXErrorSuccess && actual == pid &&
           AXUIElementSetMessagingTimeout(ax,0.30f) == kAXErrorSuccess;
}
static BOOL same(id a, id b) {
    return a && b && CFEqual((__bridge CFTypeRef)a,(__bridge CFTypeRef)b);
}
static BOOL eligible(NSRunningApplication *app) {
    return app && !app.terminated && app.processIdentifier != getpid() &&
        app.activationPolicy == NSApplicationActivationPolicyRegular && app.bundleIdentifier.length &&
        ![@[@"com.apple.Passwords",@"com.apple.systempreferences",@"com.apple.security.KeychainAccess",
            @"com.apple.SecurityAgent",@"local.inkstone.desktop"] containsObject:app.bundleIdentifier];
}

@interface InkComputerTarget : NSObject
@property(nonatomic,strong) NSRunningApplication *app;
@property(nonatomic,strong) id window;
@property(nonatomic,copy) NSString *title;
@property(nonatomic,copy) NSString *token;
@property(nonatomic) double expiry;
@end
@implementation InkComputerTarget
@end

static id application(NSRunningApplication *owner) {
    if (!eligible(owner)) return nil;
    pid_t pid = owner.processIdentifier;
    id app = CFBridgingRelease(AXUIElementCreateApplication(pid));
    return owned(app,pid) ? app : nil;
}
static NSString *windowTitle(id w, pid_t pid) {
    if (!owned(w,pid) || ![attr(w,kAXRoleAttribute) isEqual:@"AXWindow"] ||
        ![attr(w,kAXMinimizedAttribute) isEqual:@NO] || [attr(w,kAXModalAttribute) boolValue]) return nil;
    NSString *s = attr(w,kAXTitleAttribute);
    return [s isKindOfClass:NSString.class] && s.length <= 260 ? s : nil;
}
static BOOL validWindow(InkComputerTarget *t, BOOL writing) {
    if (!t || !AXIsProcessTrusted() || now() >= t.expiry || !eligible(t.app) || t.app.hidden) return NO;
    id app = application(t.app);
    NSArray *windows = attr(app,kAXWindowsAttribute);
    if (![windows isKindOfClass:NSArray.class] || ![windows containsObject:t.window] ||
        ![windowTitle(t.window,t.app.processIdentifier) isEqual:t.title]) return NO;
    if (!writing) return YES;
    // Do not activate the application, change focus, or type into whatever
    // happens to be in front. The selected window must remain its app's focus.
    return same(attr(app,kAXFocusedWindowAttribute), t.window) &&
           ![attr(t.window,CFSTR("AXSheets")) count];
}

static NSDictionary *control(id node, InkComputerTarget *t) {
    if (!owned(node,t.app.processIdentifier) || !same(attr(node,kAXWindowAttribute),t.window)) return nil;
    NSString *role = attr(node,kAXRoleAttribute);
    NSString *sub = attr(node,kAXSubroleAttribute);
    if (![role isKindOfClass:NSString.class] || [sub isEqual:@"AXSecureTextField"] ||
        [attr(node,CFSTR("AXProtectedContent")) boolValue]) return nil;
    NSString *label = clean(attr(node,kAXTitleAttribute),200);
    if (!label.length) label = clean(attr(node,kAXDescriptionAttribute),200);
    NSString *identifier = clean(attr(node,kAXIdentifierAttribute),180);
    NSString *identity = [NSString stringWithFormat:@"%@ %@ %@",label,identifier,clean(sub,100)];
    if ([identity rangeOfString:@"pass(word|code)|secure|credit|token|密码|验证码" options:NSRegularExpressionSearch|NSCaseInsensitiveSearch].location != NSNotFound) return nil;
    BOOL field = [role isEqual:@"AXTextField"] || [role isEqual:@"AXTextArea"];
    BOOL enabled = [attr(node,kAXEnabledAttribute) isEqual:@YES];
    id raw = attr(node,kAXValueAttribute);
    if (field && ![raw isKindOfClass:NSString.class]) return nil;
    if (![raw isKindOfClass:NSString.class] && ![raw isKindOfClass:NSNumber.class]) raw = @"";
    NSString *text = [raw description];
    NSString *action = @"read";
    Boolean writable = false;
    if (enabled && field && text.length<=4000 &&
        AXUIElementIsAttributeSettable((__bridge AXUIElementRef)node,kAXValueAttribute,&writable) == kAXErrorSuccess && writable)
        action = @"set_text";
    if (enabled && label.length && [@[@"AXButton",@"AXCheckBox",@"AXRadioButton",@"AXLink",@"AXDisclosureTriangle"] containsObject:role]) {
        CFArrayRef actions = NULL;
        if (AXUIElementCopyActionNames((__bridge AXUIElementRef)node,&actions)==kAXErrorSuccess) {
            NSArray *names = CFBridgingRelease(actions);
            if ([names containsObject:@"AXPress"]) action=@"press";
        }
    }
    if (!label.length && !text.length && [action isEqual:@"read"]) return nil;
    NSURL *url = attr(node,kAXURLAttribute);
    NSString *link = [url isKindOfClass:NSURL.class] ? url.absoluteString : @"";
    if ([role isEqual:@"AXLink"] && ![url isKindOfClass:NSURL.class]) action=@"read";
    if ([role isEqual:@"AXLink"] && ![link hasPrefix:@"https://"]) action=@"read";
    return @{@"role":role,@"label":label,@"id":identifier,@"value":text.length<=4000 ? text : clean(text,500),
             @"link":link ?: @"",@"action":action,@"expanded":@([attr(node,kAXExpandedAttribute) boolValue])};
}

@interface InkWorkBrowser : NSObject <WKNavigationDelegate,NSWindowDelegate>
@property(nonatomic,strong) NSWindow *window;
@property(nonatomic,strong) WKWebView *web;
@property(nonatomic) BOOL closed;
@property(atomic) BOOL loaded;
@property(atomic) BOOL committed;
@property(nonatomic) NSUInteger version;
@end

@implementation InkWorkBrowser
- (instancetype)init {
    if (!(self = [super init])) return nil;
    WKWebViewConfiguration *cfg = [WKWebViewConfiguration new];
    cfg.websiteDataStore = WKWebsiteDataStore.nonPersistentDataStore;
    cfg.preferences.javaScriptCanOpenWindowsAutomatically = NO;
    _web = [[WKWebView alloc] initWithFrame:NSMakeRect(0,0,960,600) configuration:cfg];
    _web.navigationDelegate = self;
    _window = [[NSWindow alloc] initWithContentRect:_web.frame
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskResizable|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable
        backing:NSBackingStoreBuffered defer:NO];
    _window.releasedWhenClosed = NO;
    _window.contentView = _web;
    _window.delegate = self;
    _window.title = @"Inkstone · 独立浏览器";
    [_window center];
    return self;
}
- (void)windowWillClose:(NSNotification *)note {
    self.closed = YES;
    [self.web stopLoading];
}
- (void)webView:(WKWebView *)web decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    NSURL *url = action.request.URL;
    BOOL ok = [url.scheme.lowercaseString isEqual:@"https"] && url.host.length && !url.user && !url.password &&
        action.targetFrame && !action.shouldPerformDownload;
    decision(ok ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)web didStartProvisionalNavigation:(WKNavigation *)nav {
    self.version++;
    self.loaded=NO;self.committed=NO;
    self.window.title = @"Inkstone · 正在加载…";
}
- (void)webView:(WKWebView *)web didCommitNavigation:(WKNavigation *)nav {
    self.version++;
    self.committed=YES;
    self.window.title = [NSString stringWithFormat:@"Inkstone · 独立浏览器 · %@",web.URL.host ?: @""];
}
- (void)webView:(WKWebView *)web didFinishNavigation:(WKNavigation *)nav {
    self.loaded=YES;
}
@end

@interface InkWorkSession : NSObject
@property(nonatomic,copy) NSDictionary<NSString *,InkComputerTarget *> *windows;
@property(nonatomic,strong) InkComputerTarget *target;
@property(nonatomic,copy) NSString *observation;
@property(nonatomic,copy) NSArray *nodes;
@property(nonatomic,copy) NSArray *metadata;
@property(nonatomic,copy) NSArray *positions;
@property(nonatomic,copy) NSArray *frontier;
@property(nonatomic,copy) NSString *filter;
@property(nonatomic,copy) NSString *expectedURL;
@property(nonatomic) NSUInteger expectedVersion;
@property(nonatomic,strong) InkWorkBrowser *browser;
@property(nonatomic,copy) NSString *page;
@property(nonatomic,copy) NSString *readURL;
@property(nonatomic) NSUInteger readVersion;
@property(nonatomic,copy) NSString *url;
@property(nonatomic,copy) NSArray *controls;
@property(nonatomic) NSUInteger version;
@property(nonatomic) double expiry;
@property(nonatomic) double pageExpiry;
@end
@implementation InkWorkSession
@end

static NSString *apps(InkCheck check) {
    NSMutableArray *out = [NSMutableArray array];
    for (NSRunningApplication *app in NSWorkspace.sharedWorkspace.runningApplications) {
        if (!current(check)) return stopped;
        if (!eligible(app)) continue;
        [out addObject:@{@"app":app.bundleIdentifier,@"name":clean(app.localizedName,80)}];
        if (out.count>=64) break;
    }
    return json(@{@"apps":out});
}
static NSString *listWindows(InkWorkSession *s,NSString *bundle,InkCheck check) {
    NSArray *candidates = [NSRunningApplication runningApplicationsWithBundleIdentifier:bundle];
    if (candidates.count!=1 || !eligible(candidates.firstObject)) return @"ERR:请先打开指定应用并确保只有一个实例在运行。";
    NSRunningApplication *owner = candidates.firstObject;
    id app=application(owner);
    NSArray *windows=attr(app,kAXWindowsAttribute);
    if (![windows isKindOfClass:NSArray.class]) return @"ERR:无法读取窗口列表，请检查辅助功能权限和应用状态。";
    NSMutableArray *out=[NSMutableArray array];
    NSMutableDictionary *map=[NSMutableDictionary dictionary];
    id focus=attr(app,kAXFocusedWindowAttribute);
    s.observation=nil;s.nodes=nil;s.metadata=nil;
    for (id w in windows) {
        if (!current(check)) return stopped;
        NSString *title=windowTitle(w,owner.processIdentifier);
        if (!title) continue;
        InkComputerTarget *t=[InkComputerTarget new];
        t.app=owner;t.window=w;t.title=title;t.token=newID();t.expiry=now()+180;
        map[t.token]=t;
        [out addObject:@{@"window":t.token,@"title":clean(title,260),@"focused":@(same(focus,w))}];
        if (out.count>=20) break;
    }
    s.windows=map;
    return json(@{@"app":bundle,@"windows":out});
}
// Opaque one-use cursor over the accessible subtree, scoped to this work
// session and window. Resumed pages revalidate node identity and order.
static NSArray *childrenAt(id parent,NSUInteger start,NSUInteger count) {
    CFArrayRef raw=NULL;
    AXError result=AXUIElementCopyAttributeValues((__bridge AXUIElementRef)parent,
                 kAXChildrenAttribute,start,count,&raw);
    if (result!=kAXErrorSuccess || !raw) return @[];
    return CFBridgingRelease(raw);
}
static BOOL stillAt(NSDictionary *position) {
    id parent=position[@"parent"];
    if (!parent) return YES;
    return same(childrenAt(parent,[position[@"index"] unsignedIntegerValue],1).firstObject,position[@"node"]);
}
static NSString *observe(InkWorkSession *s, InkComputerTarget *t, NSDictionary *args, InkCheck check) {
    if (!validWindow(t,NO)) return stale;
    BOOL resume=args[@"cursor"]!=nil;
    if (resume && (![args[@"cursor"] isEqual:s.observation]||s.target!=t||!s.frontier.count||now()>=s.expiry)) return stale;
    NSMutableArray *queue=resume?[s.frontier mutableCopy]:[NSMutableArray arrayWithObject:@{@"node":t.window}];
    NSString *query=resume?s.filter:args[@"query"];
    s.observation=nil;s.frontier=nil;s.nodes=nil;s.metadata=nil;s.positions=nil;
    NSMutableArray *nodes=[NSMutableArray array],*positions=[NSMutableArray array],*items=[NSMutableArray array],*summary=[NSMutableArray array];
    NSUInteger budget=7200,j=0;
    while (j<queue.count && items.count<60 && budget>0 && j<360) {
        if (!check.active(check.context)) return stopped;
        NSDictionary *position=queue[j++];
        id e=position[@"node"];
        if (!owned(e,t.app.processIdentifier)||!stillAt(position)) return stale;
        BOOL more=position[@"offset"]!=nil;
        NSDictionary *item=(!more&&e!=t.window)?control(e,t):nil;
        if (item && (!query.length||[item[@"label"] localizedCaseInsensitiveContainsString:query]||
            [item[@"value"] localizedCaseInsensitiveContainsString:query])) {
            [nodes addObject:e];
            [positions addObject:position];
            [items addObject:item];
            NSDictionary *info=@{@"element":@(items.count),@"role":item[@"role"],@"action":item[@"action"],
                 @"label":item[@"label"],@"value":clean(item[@"value"],300)};
            [summary addObject:info];
            NSUInteger used=[info.description length];
            budget=used<budget?budget-used:0;
        }
        if ([attr(e,kAXSubroleAttribute) isEqual:@"AXSecureTextField"] ||
            [attr(e,CFSTR("AXProtectedContent")) boolValue]) continue;
        NSUInteger start=[position[@"offset"] unsignedIntegerValue];
        if (start && !same(childrenAt(e,start-1,1).firstObject,position[@"last"])) return stale;
        NSArray *children=childrenAt(e,start,64);
        for (NSUInteger k=0;k<children.count;k++) {
            [queue addObject:@{@"node":children[k],@"parent":e,@"index":@(start+k)}];
        }
        if (children.count==64) {
            NSMutableDictionary *next=[position mutableCopy];
            next[@"offset"]=@(start+children.count);next[@"last"]=children.lastObject;
            [queue addObject:next];
        }
        if (queue.count-j>4096) return @"ERR:窗口结构过大，请缩小范围或手动接管。";
    }
    if (!current(check) || !validWindow(t,NO)) return stale;
    if (!items.count && !query.length && j>=queue.count && !resume) return @"ERR:这个窗口没有可访问的文字或控件，未尝试点击。请手动接管。";
    s.frontier=[queue subarrayWithRange:NSMakeRange(j,queue.count-j)];
    s.filter=query;
    s.observation=newID();s.expiry=now()+90;s.target=t;s.nodes=nodes;s.metadata=items;s.positions=positions;
    return json(@{@"window":t.token,@"title":clean(t.title,260),@"observation":s.observation,@"controls":summary,
        @"visited":@(j),@"truncated":@(s.frontier.count>0),@"nextCursor":s.frontier.count?s.observation:NSNull.null});
}
static NSString *act(InkWorkSession *s,NSDictionary *args,BOOL press,BOOL describe,InkCheck check) {
    NSUInteger index=[args[@"element"] unsignedIntegerValue]-1;
    if (![s.observation isEqual:args[@"observation"]] || now()>=s.expiry || index>=s.nodes.count) return stale;
    InkComputerTarget *t=s.target;
    id node=s.nodes[index];
    if (!stillAt(s.positions[index])) return stale;
    NSDictionary *item=s.metadata[index];
    if (![item[@"action"] isEqual:press?@"press":@"set_text"]) return stale;
    if (describe) return [NSString stringWithFormat:@"%@ · %@\n%@ #%lu %@ %@\n%@",
       t.app.bundleIdentifier,clean(t.title,260),press?@"按下":@"替换整个输入框",(unsigned long)index+1,
       item[@"label"],clean(item[@"link"],512),press?@"":args[@"text"]];
    s.observation=nil;s.nodes=nil;s.metadata=nil;
    uint64_t count=inputCount();
    if (!validWindow(t,YES) || ![control(node,t) isEqual:item] || !current(check) ||
        count!=inputCount() || !AXIsProcessTrusted()) return stale;
    AXUIElementRef ax=(__bridge AXUIElementRef)node;
    if (press) AXUIElementPerformAction(ax,kAXPressAction);
    else AXUIElementSetAttributeValue(ax,kAXValueAttribute,(__bridge CFStringRef)args[@"text"]);
    if (!current(check) || !AXIsProcessTrusted() || !eligible(t.app) ||
        !same(attr(node,kAXWindowAttribute),t.window) || count!=inputCount()) return unknown;
    if (!press) return [control(node,t)[@"value"] isEqual:args[@"text"]] && [attr(node,kAXValueAttribute) isEqual:args[@"text"]] ?
        @"已回读指定输入框，内容一致。没有执行发送操作。" : unknown;
    NSDictionary *after=control(node,t);
    if (after && (![item[@"value"] isEqual:after[@"value"]] || ![item[@"expanded"] isEqual:after[@"expanded"]]))
        return @"已回读到目标控件状态变化，请重新观察窗口核对任务结果。";
    NSString *newTitle=windowTitle(t.window,t.app.processIdentifier);
    if (newTitle && ![newTitle isEqual:t.title]) return @"已读到窗口标题变化，请重新获取窗口并核对任务结果。";
    return unknown;
}

typedef NSAppleEventDescriptor AE;
static AE *noteEvent(AE *target, AEEventID op) {
    return [AE appleEventWithEventClass:kAECoreSuite eventID:op targetDescriptor:target
                              returnID:kAutoGenerateReturnID transactionID:kAnyTransactionID];
}
static NSString *createNote(NSString *text, InkCheck check) {
    // No AppleScript or generated source. Send structured data to the Apple
    // application at its system path. Use its returned object for readback,
    // never "the first note" or a search by title.
    NSArray *notes = [NSRunningApplication runningApplicationsWithBundleIdentifier:@"com.apple.Notes"];
    NSRunningApplication *app = notes.firstObject;
    if (notes.count!=1 || app.terminated ||
        ![app.executableURL.path isEqual:@"/System/Applications/Notes.app/Contents/MacOS/Notes"])
        return @"ERR:请先打开 Mac 的「备忘录」再继续，尚未新建。";
    AE *target=[AE descriptorWithProcessIdentifier:app.processIdentifier];
    if (!target || !current(check)) return stopped;
    if (AEDeterminePermissionToAutomateTarget(target.aeDesc,kAECoreSuite,kAECreateElement,true)!=noErr)
        return @"ERR:未新建。请在系统设置「隐私与安全性 → 自动化」允许 Inkstone 操作备忘录。";
    NSString *body=[[[[text stringByReplacingOccurrencesOfString:@"&" withString:@"&amp;"]
        stringByReplacingOccurrencesOfString:@"<" withString:@"&lt;"]
        stringByReplacingOccurrencesOfString:@">" withString:@"&gt;"]
        stringByReplacingOccurrencesOfString:@"\n" withString:@"<br>"];
    AE *event = noteEvent(target,kAECreateElement), *properties=[AE recordDescriptor];
    [properties setDescriptor:[AE descriptorWithString:body] forKeyword:'body'];
    [event setParamDescriptor:[AE descriptorWithTypeCode:'note'] forKeyword:keyAEObjectClass];
    [event setParamDescriptor:properties forKeyword:keyAEPropData];
    if (!current(check) || app.terminated) return stopped;
    AE *reply=[event sendEventWithOptions:NSAppleEventSendWaitForReply|NSAppleEventSendNeverInteract timeout:5 error:nil];
    AE *note=[reply paramDescriptorForKeyword:keyDirectObject];
    if (!current(check) || !note || note.descriptorType!=typeObjectSpecifier || app.terminated) return unknown;
    AE *key=[AE descriptorWithTypeCode:'text'];
    // Borrowed copies; disposeInputs=false keeps NSAppleEventDescriptor ownership intact.
    AEDesc property, parent=*note.aeDesc, propKey=*key.aeDesc;
    if (CreateObjSpecifier(typeProperty,&parent,formPropertyID,&propKey,false,&property)!=noErr) return unknown;
    AE *read=noteEvent(target,kAEGetData);
    [read setParamDescriptor:[[AE alloc] initWithAEDescNoCopy:&property] forKeyword:keyDirectObject];
    if (!current(check)) return unknown;
    AE *checkReply=[read sendEventWithOptions:NSAppleEventSendWaitForReply|NSAppleEventSendNeverInteract timeout:5 error:nil];
    NSString *actual=[checkReply paramDescriptorForKeyword:keyDirectObject].stringValue;
    NSCharacterSet *nl=NSCharacterSet.newlineCharacterSet;
    if (![[actual stringByTrimmingCharactersInSet:nl] isEqual:[text stringByTrimmingCharactersInSet:nl]]) return unknown;
    return @"已经新建 1 条备忘录并回读，正文一致。";
}

// Read the final committed URL on the main queue. This is also the origin
// bound to the preapproval description; cross-site redirects are not silently
// approved by an earlier request to read a page.
static NSString *location(InkWorkBrowser *browser, NSUInteger *version) {
    __block NSString *url=nil;
    __block NSUInteger revision=0;
    dispatch_sync(dispatch_get_main_queue(), ^{
        if (!browser.closed && browser.loaded && browser.committed && browser.window.visible && !browser.window.miniaturized && !browser.web.loading &&
            [browser.web.URL.scheme.lowercaseString isEqual:@"https"]) {
            url=browser.web.URL.absoluteString;
            revision=browser.version;
        }
    });
    *version=revision;
    return url;
}

static NSString *browserCall(InkWorkSession *s,NSString *name,NSDictionary *args,BOOL describe,
                              InkCheck check,NSString *script) {
    if (NSThread.isMainThread) return @"ERR:请由工作线程打开浏览器。";
    if ([name isEqual:@"browser_open"]) {
        NSURL *url=[NSURL URLWithString:args[@"url"]];
        if (!url.host.length || url.user || url.password || ![url.scheme isEqual:@"https"] ||
            ![url.absoluteString isEqual:args[@"url"]]) return @"ERR:请使用完整 HTTPS 网址。";
        if (describe) return [NSString stringWithFormat:@"在本次工作独立的临时浏览器中打开网页\n%@",url.absoluteString];
        s.page=nil;s.controls=nil;s.readURL=nil;s.expectedURL=nil;
        __block BOOL launched=NO;
        dispatch_sync(dispatch_get_main_queue(), ^{
            if (!current(check)) return;
            if (!s.browser || s.browser.closed) s.browser=[InkWorkBrowser new];
            s.browser.loaded=NO;s.browser.committed=NO;
            [s.browser.window makeKeyAndOrderFront:nil];
            if (!current(check)) return;
            launched=[s.browser.web loadRequest:[NSURLRequest requestWithURL:url]]!=nil;
        });
        if (!launched) return stale;
        for (int i=0;i<120 && current(check);i++) {
            [NSThread sleepForTimeInterval:0.08];
            NSUInteger v;
            NSString *loaded=location(s.browser,&v);
            if (loaded && s.browser.committed && s.browser.loaded) {
                s.expectedURL=loaded;s.expectedVersion=v;
                return [NSString stringWithFormat:@"已加载 %@，请用 browser_observe 核对当前页面。", [NSURL URLWithString:loaded].host];
            }
        }
        return unknown;
    }
    InkWorkBrowser *b=s.browser;
    if (!b) return @"ERR:本次工作未打开独立浏览器，请先使用 browser_open。";
    BOOL reading=[name isEqual:@"browser_observe"];
    BOOL press=[name isEqual:@"browser_press"];
    NSUInteger revision=0;
    NSString *url=location(b,&revision);
    if (!url) return @"ERR:目标网页尚未加载、已最小化或已关闭，请检查独立浏览器。";
    NSMutableDictionary *request=[args mutableCopy];
    request[@"url"]=url;
    request[@"name"]=name;
    NSString *link=nil;
    if (reading) {
        if (s.expectedURL && (![s.expectedURL isEqual:url] || revision!=s.expectedVersion)) return stale;
        if (args[@"cursor"] && (![s.page isEqual:args[@"cursor"]] || now()>=s.pageExpiry ||
            ![s.url isEqual:url] || s.version!=revision)) return stale;
        if (describe) {
            s.readURL=url;
            s.readVersion=revision;
            return [NSString stringWithFormat:@"读取独立浏览器当前网页的内容和控件\n%@",url];
        }
        if (s.readURL && (![url isEqual:s.readURL] || revision!=s.readVersion)) return stale;
        s.readURL=nil;
        request[@"observation"]=newID();
    } else {
        NSUInteger i=[args[@"element"] unsignedIntegerValue]-1;
        if (![s.page isEqual:args[@"observation"]] || now()>=s.pageExpiry || i>=s.controls.count ||
            s.version!=revision || ![s.url isEqual:url]) return stale;
        NSDictionary *node=s.controls[i];
        if (![node[@"action"] isEqual:press?@"press":@"set_text"]) return stale;
        link=node[@"href"];
        if (describe) return [NSString stringWithFormat:@"%@\n%@ #%lu %@\n%@\n%@",
             url,press?@"点击网页控件":@"替换网页输入框内容",(unsigned long)i+1,clean(node[@"label"],160),
             clean(link ?: node[@"form"],1000), press?@"":args[@"text"]];
    }
    s.page=nil;s.controls=nil;
    dispatch_semaphore_t done=dispatch_semaphore_create(0);
    __block NSString *result=nil;
    __block BOOL submitted=NO;
    dispatch_sync(dispatch_get_main_queue(), ^{
        if (!current(check) || b.closed || !b.window.visible || b.window.miniaturized || b.web.loading || b.version!=revision ||
            ![b.web.URL.absoluteString isEqual:url]) return;
        request[@"deadline"]=@(NSDate.date.timeIntervalSince1970*1000 + 1500);
        submitted=YES;
        // No source concatenation. The script lives in an isolated world,
        // without a webview IPC bridge, camera grant, storage profile or popups.
        [b.web callAsyncJavaScript:script arguments:@{@"request":request} inFrame:nil
            inContentWorld:WKContentWorld.defaultClientWorld completionHandler:^(id value,NSError *error) {
                if (!error && [value isKindOfClass:NSString.class]) result=value;
                dispatch_semaphore_signal(done);
            }];
    });
    if (!submitted) return stale;
    if (dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,4*NSEC_PER_SEC)) || !current(check))
        return reading ? stopped : unknown;
    NSUInteger after;
    NSString *last=location(b,&after);
    if (reading) {
        if ([result isEqual:@"takeover"]) return @"ERR:该页面需要登录或身份验证。请由用户在独立浏览器中完成验证，再重新观察。";
        if (!result || ![url isEqual:last] || revision!=after) return stale;
        NSDictionary *data=[NSJSONSerialization JSONObjectWithData:[result dataUsingEncoding:NSUTF8StringEncoding] options:0 error:nil];
        if (![data isKindOfClass:NSDictionary.class] || ![data[@"controls"] isKindOfClass:NSArray.class] ||
            ![data[@"observation"] isEqual:request[@"observation"]] || ![data[@"url"] isEqual:url]) return stale;
        s.expectedURL=nil;
        s.url=url;s.version=revision;s.page=data[@"observation"];s.pageExpiry=now()+90;s.controls=data[@"controls"];
        return result;
    }
    if ([result isEqual:@"stale"]) return stale;
    if ([result isEqual:@"verified"] && [last isEqual:url] && revision==after)
        return @"已回读网页输入框，内容一致。没有点击提交。";
    if (press && [result isEqual:@"toggled"] && [last isEqual:url] && revision==after) {
        s.expectedURL=last;s.expectedVersion=after;
        return @"已回读到目标控件状态变化，请重新读取页面核对结果。";
    }
    if (press && link.length) {
        for (int i=0;i<50 && current(check);i++) {
            last=location(b,&after);
            if ([last isEqual:link] && (![url isEqual:last] || revision!=after)) {
                s.expectedURL=last;s.expectedVersion=after;
                return @"已核对导航目标，请用 browser_observe 检查页面。";
            }
            [NSThread sleepForTimeInterval:0.08];
        }
    }
    return unknown;
}

static NSString *run(InkWorkSession *s,NSDictionary *input,InkCheck check,NSString *script) {
    NSString *name=input[@"name"];
    NSDictionary *args=input[@"args"];
    BOOL describe=[input[@"describe"] boolValue];
    if (!describe && !current(check)) return stopped;
    if ([name hasPrefix:@"browser_"]) return browserCall(s,name,args,describe,check,script);
    if ([name isEqual:@"desktop_apps"]) return describe ? @"列出正在运行的普通应用名称与标识" : apps(check);
    if ([name isEqual:@"desktop_new_note"]) {
        return describe ? [NSString stringWithFormat:@"在 Mac 备忘录的默认账户中新建 1 条笔记，可能同步到云端。\n\n%@",args[@"text"]]
                        : createNote(args[@"text"],check);
    }
    if (!describe && !AXIsProcessTrusted()) return noAccess;
    if ([name isEqual:@"desktop_windows"]) return describe ?
        [NSString stringWithFormat:@"读取 %@ 的窗口标题",args[@"app"]] : listWindows(s,args[@"app"],check);
    if ([name isEqual:@"desktop_observe"]) {
        InkComputerTarget *t=s.windows[args[@"window"]];
        if (!t || now()>=t.expiry) return stale;
        return describe ? [NSString stringWithFormat:@"读取窗口中的可访问文本与控件\n%@ · %@",t.app.bundleIdentifier,clean(t.title,260)]
                        : observe(s,t,args,check);
    }
    if ([name isEqual:@"desktop_set_text"] || [name isEqual:@"desktop_press"])
        return act(s,args,[name isEqual:@"desktop_press"],describe,check);
    return stale;
}

const void *ink_computer_new(void) {
    @autoreleasepool { return CFBridgingRetain([InkWorkSession new]); }
}
void ink_computer_release(const void *ptr) {
    @autoreleasepool {
        InkWorkSession *s=CFBridgingRelease(ptr);
        if (s.browser) dispatch_async(dispatch_get_main_queue(), ^{
            [s.browser.window close];
            s.browser=nil;
        });
    }
}
void ink_computer_free(char *p) { free(p); }
char *ink_computer_call(const void *session,const char *bytes,const char *script,
                       const void *context,bool (*active)(const void *)) {
    @autoreleasepool {
        @try {
            NSData *data=[NSData dataWithBytes:bytes length:strlen(bytes)];
            NSDictionary *input=[NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
            InkCheck check={context,active};
            NSString *value=run((__bridge InkWorkSession *)session,input,check,[NSString stringWithUTF8String:script]);
            const char *str=(value ?: stale).UTF8String;
            return str ? strdup(str) : NULL;
        } @catch (NSException *e) { return strdup(unknown.UTF8String); }
    }
}
