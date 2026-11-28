cmake_minimum_required(VERSION 3.19)
project(openexecBalance LANGUAGES CXX)

find_package(pxr CONFIG REQUIRED)
if(PXR_VERSION LESS 2608)
    message(FATAL_ERROR "OpenUSD 26.08 or later is required for OpenExec attribute connections")
endif()
add_executable(checkBalance check.cpp balance.cpp)
target_compile_features(checkBalance PRIVATE cxx_std_17)
target_link_libraries(checkBalance PRIVATE execUsd usdGeom)

enable_testing()
add_test(NAME balance COMMAND checkBalance "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CMAKE_CURRENT_SOURCE_DIR}/../../tests/fixtures/coverage/openexec/balance.usda")
