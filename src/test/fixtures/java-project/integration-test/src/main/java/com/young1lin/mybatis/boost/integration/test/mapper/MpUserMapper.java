package com.young1lin.mybatis.boost.integration.test.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import com.young1lin.mybatis.boost.integration.test.domain.MpUser;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;

import java.util.List;

@Mapper
public interface MpUserMapper extends BaseMapper<MpUser> {

    // One in-body custom method, to contrast with inherited BaseMapper methods.
    List<MpUser> selectByName(@Param("name") String name);
}
