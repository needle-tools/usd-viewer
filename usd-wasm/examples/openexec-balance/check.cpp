#include "pxr/base/plug/registry.h"
#include "pxr/exec/execUsd/cacheView.h"
#include "pxr/exec/execUsd/request.h"
#include "pxr/exec/execUsd/system.h"
#include "pxr/exec/execUsd/valueKey.h"
#include "pxr/usd/usd/stage.h"
#include "pxr/usd/usd/attribute.h"

#include <cmath>
#include <iostream>
#include <string>

PXR_NAMESPACE_USING_DIRECTIVE

int main(int argc, char **argv)
{
    if (argc != 3) return 1;
    const std::string example = argv[1];
    if (PlugRegistry::GetInstance().RegisterPlugins(example + "/resources").empty()) return 1;
    const auto stage = UsdStage::Open(argv[2]);
    if (!stage) return 1;
    const auto attr = [&](const char *path) { return stage->GetAttributeAtPath(SdfPath(path)); };
    const auto rotation = attr("/Scale/Beam.xformOp:rotateZ");
    ExecUsdSystem system(stage);
    auto request = system.BuildRequest({
        ExecUsdValueKey(attr("/Scale.balance:torque")), ExecUsdValueKey(rotation),
        ExecUsdValueKey(attr("/Scale.balance:angle"))
    });
    if (!request.IsValid()) return 1;
    const auto matches = [&](double expectedTorque, double expectedAngle) {
        auto values = system.Compute(request);
        const auto torque = values.Get(0);
        const auto angle = values.Get(1);
        const auto sourceAngle = values.Get(2);
        double authoredAngle;
        if (!sourceAngle.IsHolding<double>() || !rotation.Get(&authoredAngle) || authoredAngle != 0) return false;
        if (!torque.IsHolding<double>() || !angle.IsHolding<double>()) return false;
        std::cout << torque.Get<double>() << " N m, " << angle.Get<double>() << " degrees\n";
        return std::abs(torque.Get<double>() - expectedTorque) < 1e-8 &&
               std::abs(angle.Get<double>() - expectedAngle) < 1e-8 &&
               std::abs(sourceAngle.Get<double>() - expectedAngle) < 1e-8;
    };
    system.ChangeTime(UsdTimeCode(0));
    if (!matches(0, 0)) return 1;
    system.ChangeTime(UsdTimeCode(24));
    if (!matches(-9.81, -19.62)) return 1;
    if (!attr("/Scale.balance:rightMass").Set(0.5, UsdTimeCode(24))) return 1;
    if (!matches(4.905, 9.81)) return 1;
    system.ChangeTime(UsdTimeCode(0));
    return matches(0, 0) ? 0 : 1;
}
