//go:build android || ios

package main

/*
#include <stdlib.h>
*/
import "C"
import "unsafe"

//export CMLNetwork
func CMLNetwork(action, dir, target *C.char) *C.char {
	return C.CString(mobile(C.GoString(action), C.GoString(dir), C.GoString(target)))
}

//export CMLFree
func CMLFree(value *C.char) { C.free(unsafe.Pointer(value)) }
