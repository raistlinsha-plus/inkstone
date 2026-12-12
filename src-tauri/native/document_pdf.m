// Read the text layer only. Inkstone retains the original PDF alongside the note.
#import <Foundation/Foundation.h>
#import <PDFKit/PDFKit.h>
#include <stdlib.h>

char *ink_pdf_pages(const unsigned char *bytes, size_t length) {
    @autoreleasepool {
        @try {
            NSData *input = [NSData dataWithBytes:bytes length:length];
            PDFDocument *doc = [[PDFDocument alloc] initWithData:input];
            id result;
            if (!doc || !doc.pageCount) {
                result = @"PDF 已损坏或没有页面";
            } else if (doc.isLocked || !doc.allowsCopying) {
                result = @"PDF 已加密或禁止复制文字，请先提供允许提取文字的副本";
            } else if (doc.pageCount > 2000) {
                result = @"PDF 超过 2000 页，请分卷导入";
            } else {
                NSMutableArray *pages = [NSMutableArray array];
                NSUInteger size = 0;
                for (NSUInteger i = 0; i < doc.pageCount; ++i) {
                    @autoreleasepool {
                        NSString *text = [doc pageAtIndex:i].string ?: @"";
                        size += [text lengthOfBytesUsingEncoding:NSUTF8StringEncoding];
                        if (size <= 2097152) [pages addObject:text];
                    }
                    if (size > 2097152) break;
                }
                result = size > 2097152 ? @"PDF 文本超过 2 MB，请分卷导入" : pages;
            }
            NSData *json = [NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingFragmentsAllowed error:nil];
            NSString *value = [[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding];
            return value ? strdup(value.UTF8String) : NULL;
        } @catch (NSException *exception) {
            return NULL;
        }
    }
}
void ink_pdf_free(char *p) { free(p); }
