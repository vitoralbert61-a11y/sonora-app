# Métodos que a tela (JavaScript) chama em window.SonoraNative: o R8 não pode renomear nem apagar.
-keepattributes JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
# Media3 e AndroidX já trazem as próprias regras.
