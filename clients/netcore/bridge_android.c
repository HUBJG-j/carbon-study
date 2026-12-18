#include <jni.h>
#include "_cgo_export.h"

JNIEXPORT jstring JNICALL
Java_app_carbonmodellab_study_PrivateNetwork_request(JNIEnv *env, jclass klass, jstring action, jstring dir, jstring host) {
    if (!action || !dir || !host) return NULL;
    const char *a=(*env)->GetStringUTFChars(env,action,NULL);
    if (!a) return NULL;
    const char *d=(*env)->GetStringUTFChars(env,dir,NULL);
    const char *h=d?(*env)->GetStringUTFChars(env,host,NULL):NULL;
    char *r=h?CMLNetwork((char *)a,(char *)d,(char *)h):NULL;
    (*env)->ReleaseStringUTFChars(env,action,a);
    if (d) (*env)->ReleaseStringUTFChars(env,dir,d);
    if (h) (*env)->ReleaseStringUTFChars(env,host,h);
    if (!r) return NULL;
    jstring value=(*env)->NewStringUTF(env,r);
    CMLFree(r);
    return value;
}
