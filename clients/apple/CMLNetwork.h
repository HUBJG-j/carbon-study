#pragma once
// Device builds use the same Go core as Android, via a small C ABI.
extern char *CMLNetwork(const char *action, const char *directory, const char *authority);
extern void CMLFree(char *value);
