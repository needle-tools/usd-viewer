# Include after OpenUSD's project(usd), before its binding targets exist.
include_guard(GLOBAL)
function(attach_balance)
    if(TARGET emHdBindings.jspi)
        set(bindings emHdBindings.jspi)
    else()
        set(bindings emHdBindings)
    endif()
    if(NOT TARGET ${bindings} OR NOT TARGET execUsd)
        message(FATAL_ERROR "Balance requires an Emscripten Hydra build with OpenExec")
    endif()
    set(example "${CMAKE_CURRENT_FUNCTION_LIST_DIR}")
    target_sources(${bindings} PRIVATE "${example}/balance.cpp")
    target_link_options(${bindings} PRIVATE
        "SHELL:--embed-file \"${example}/resources@/usd/openexecBalance/resources\"")
    set_property(TARGET ${bindings} APPEND PROPERTY LINK_DEPENDS
        "${example}/resources/generatedSchema.usda" "${example}/resources/plugInfo.json")
endfunction()
cmake_language(DEFER CALL attach_balance)
