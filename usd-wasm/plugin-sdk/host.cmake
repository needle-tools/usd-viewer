# Include with CMAKE_PROJECT_usd_INCLUDE in an hdEmscripten build tree.
include_guard(GLOBAL)
function(configure_usd_plugin_host)
    if(TARGET emHdBindings.jspi)
        set(host emHdBindings.jspi)
    elseif(TARGET emHdBindings)
        set(host emHdBindings)
    else()
        message(FATAL_ERROR "Configure the OpenUSD fork with the hdEmscripten target enabled")
    endif()
    target_compile_options(${host} PRIVATE -fPIC)
    target_link_options(${host} PRIVATE -sMAIN_MODULE=1)

    # Emscripten 4.0.23 uses the __asyncjs__ name for this JS import. With
    # dynamic linking the Asyncify resolver's address relocation needs it too.
    if(host STREQUAL "emHdBindings")
        # Asyncify's pthread entry calls dynCall_ii. Emscripten 4.0.23's
        # reduced JS export pass runs before Binaryen generates the dynCalls.
        target_link_options(${host} PRIVATE -sEXPORT_ALL=1)
        set(resolver "${PROJECT_SOURCE_DIR}/pxr/usdImaging/hdEmscripten/httpResolver/resolver.cpp")
        set_property(SOURCE "${resolver}" TARGET_DIRECTORY httpResolver APPEND PROPERTY
            COMPILE_DEFINITIONS fetch_asset=__asyncjs__fetch_asset)
    endif()
endfunction()
cmake_language(DEFER CALL configure_usd_plugin_host)
